import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";
import {
  initProductSchema,
  createProductLifecycle,
  installProductRoutes,
  DAY,
} from "./productLifecycle.js";
import { planImport } from "./productImport.js";
import { runProductEmails } from "./productEmails.js";
function fixture() {
  const db = new Database(":memory:");
  db.exec(
    `CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);CREATE TABLE users(id INTEGER PRIMARY KEY,company_id INTEGER,login TEXT);CREATE TABLE proposal_requests(id INTEGER PRIMARY KEY,name TEXT,contact TEXT,company TEXT,needs TEXT);INSERT INTO companies VALUES(1,'Новый'),(2,'Существующий');INSERT INTO users VALUES(1,1,'test@example.com'),(2,2,'old@example.com');`,
  );
  initProductSchema(db);
  let time = Date.UTC(2026, 10, 4);
  const product = createProductLifecycle(db, { now: () => time }),
    user = { id: 1, sub: 1, companyId: 1, role: "director" };
  return { db, product, user, advance: (d) => (time += d * DAY) };
}
test("enrollment starts 14 days; existing companies keep access; activation is tenant scoped within seven days", () => {
  const f = fixture();
  f.product.enroll(f.user, false, "demo");
  assert.equal(f.product.status(1).daysLeft, 14);
  assert.equal(f.product.status(2).managed, false);
  assert.equal(f.product.status(2).readonly, false);
  f.product.record(f.user, "rack_created");
  f.product.record(f.user, "item_added", { qty: 1 });
  assert.equal(f.product.status(1).activatedAt, null);
  f.product.record({ ...f.user, companyId: 2 }, "search_used");
  assert.equal(f.product.status(1).activatedAt, null);
  f.product.record(f.user, "qr_opened");
  assert.ok(f.product.status(1).activatedAt);
  assert.equal(f.product.status(1).onboarding.steps.length, 3);
  f.advance(15);
  assert.equal(f.product.status(1).readonly, true);
  f.db.close();
});
test("late actions cannot activate, expired writes denied web/mobile, paid access restores writes, legacy remains writable", () => {
  const f = fixture();
  f.product.enroll(f.user, true, "");
  f.advance(8);
  for (const e of ["rack_created", "item_added", "search_used"])
    f.product.record(f.user, e);
  assert.equal(f.product.status(1).activatedAt, null);
  f.advance(7);
  const response = {
    status(n) {
      this.code = n;
      return this;
    },
    json(v) {
      this.body = v;
      return this;
    },
  };
  for (const path of [
    "/api/warehouse/state",
    "/api/mobile/item/a/action",
    "/api/warehouse/import",
  ])
    assert.equal(
      f.product.guard({ user: f.user, path, method: "POST" }, response),
      true,
    );
  assert.equal(response.body.code, "TRIAL_EXPIRED");
  assert.equal(
    f.product.guard(
      { user: f.user, path: "/api/warehouse/state", method: "GET" },
      response,
    ),
    false,
  );
  assert.equal(
    f.product.guard(
      {
        user: { ...f.user, companyId: 2 },
        path: "/api/warehouse/state",
        method: "PUT",
      },
      response,
    ),
    false,
  );
  f.db
    .prepare(
      "UPDATE product_accounts SET plan=?,paid_until=? WHERE company_id=1",
    )
    .run("standard", Date.UTC(2027, 0, 1));
  assert.equal(
    f.product.guard(
      { user: f.user, path: "/api/warehouse/state", method: "PUT" },
      response,
    ),
    false,
  );
  f.db.close();
});
test("snapshot events follow successful diff without duplicate creation events", () => {
  const f = fixture();
  f.product.enroll(f.user, false, "");
  const empty = { items: [], shelves: [], floorZones: [], rooms: [] },
    next = {
      items: [{ id: "i", quantity: 2 }],
      shelves: [{ id: "s" }],
      floorZones: [{ id: "z", kind: "storage" }],
      rooms: [],
    };
  f.product.recordSnapshot(f.user, empty, next);
  f.product.recordSnapshot(f.user, next, next);
  assert.equal(
    f.db
      .prepare(
        "SELECT count(*) n FROM product_events WHERE event='rack_created'",
      )
      .get().n,
    1,
  );
  assert.equal(
    f.db
      .prepare(
        "SELECT count(*) n FROM product_events WHERE event='onboarding_step_completed'",
      )
      .get().n,
    3,
  );
  f.db.close();
});
test("import preserves originals, validates quantities/addresses and duplicate policies", () => {
  const original = {
    items: [],
    shelves: [
      {
        id: "s",
        name: "Стеллаж 1",
        beamTiers: 4,
        width: 3.5,
        depth: 1.2,
        slotColumns: 3,
        slotRows: 1,
      },
    ],
    boxes: [],
    pallets: [],
    rooms: [],
  };
  const result = planImport(original, [
    {
      name: "A",
      sku: "a",
      quantity: 0,
      address: "Стеллаж 1 / ярус 3 / слот 2",
    },
    { name: "", quantity: 2 },
    { name: "B", quantity: -1 },
    { name: "C", quantity: 1, address: "Нет / ярус 1 / слот 1" },
  ]);
  assert.equal(result.ok, 1);
  assert.equal(result.errors.length, 3);
  assert.equal(original.items.length, 0);
  assert.equal(result.snapshot.items[0].shelfLevel, 2);
  assert.equal(result.snapshot.items[0].shelfSlot, 1);
  assert.equal(result.snapshot.items[0].quantity, 0);
  assert.equal(
    planImport(result.snapshot, [{ name: "A", sku: "a", quantity: 9 }], "skip")
      .ok,
    0,
  );
  const updated = planImport(
    result.snapshot,
    [{ name: "A", sku: "a", quantity: 9 }],
    "update",
  );
  assert.equal(updated.snapshot.items.length, 1);
  assert.equal(updated.snapshot.items[0].quantity, 9);
  assert.equal(
    planImport(result.snapshot, [{ name: "A", sku: "a", quantity: 9 }], "new")
      .snapshot.items.length,
    2,
  );
});
test("email schedule requires opt-in, stops after activation and keeps unsubscribe links valid", async () => {
  const f = fixture();
  f.product.enroll(f.user, false, "");
  f.advance(1);
  const sent = [];
  const options = {
    now: () => Date.UTC(2026, 10, 5),
    send: async (m) => sent.push(m),
  };
  await runProductEmails(f.db, f.product, options);
  assert.equal(sent.length, 0);
  f.product.setConsent(1, true);
  await runProductEmails(f.db, f.product, options);
  assert.equal(sent.length, 1);
  await runProductEmails(f.db, f.product, options);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Отписаться/);
  for (const e of ["rack_created", "item_added", "search_used"])
    f.product.record(f.user, e);
  f.advance(3);
  await runProductEmails(f.db, f.product, {
    ...options,
    now: () => Date.UTC(2026, 10, 8),
  });
  assert.equal(sent.length, 1);
  f.db.close();
});
test("HTTP onboarding and consent persist; unknown events rejected; requests stored without PII in analytics", async (t) => {
  const f = fixture();
  f.product.enroll(f.user, false, "");
  const app = express();
  app.use(express.json());
  installProductRoutes(app, {
    db: f.db,
    product: f.product,
    authMiddleware: (req, res, next) => {
      req.user = f.user;
      next();
    },
    adminOnly: (req, res, next) => next(),
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.close();
    f.db.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(url + "/api/product/onboarding", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hidden: true, namePromptDone: true }),
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).onboarding.hidden, true);
  r = await fetch(url + "/api/product/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: "payment_completed" }),
  });
  assert.equal(r.status, 400);
  r = await fetch(url + "/api/product/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "invoice",
      name: "Тест",
      email: "test@example.com",
      inn: "1234567890",
      plan: "standard",
    }),
  });
  assert.equal(r.status, 200);
  assert.equal(
    f.db.prepare("SELECT count(*) n FROM proposal_requests").get().n,
    1,
  );
  const events = f.db.prepare("SELECT properties FROM product_events").all();
  assert.ok(events.every((e) => !e.properties.includes("@")));
});

test("template revisions prevent lost edits and isolate users and companies", async t => {
  const f = fixture();
  initProductSchema(f.db);
  const app = express();
  app.use(express.json());
  installProductRoutes(app, {
    db: f.db, product: f.product,
    authMiddleware(req, res, next) { req.user = f.user; next(); },
    adminOnly(req, res, next) { next(); },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.close(); f.db.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/product/print-templates`;
  const save = revision => fetch(url, {
    method: "PUT", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({accountKey: "1:1", revision, selectedId: "one",
      templates: [{id:"one", name:"Коробка", paperWidthMm:60, paperHeightMm:30, elements:[]}]}),
  });
  assert.equal((await save(0)).status, 200);
  assert.equal((await save(0)).status, 409);
  assert.equal((await save(1)).status, 200);
  assert.equal((await (await fetch(url)).json()).templates[0].name, "Коробка");
  f.user.companyId = 2;
  assert.equal((await save(2)).status, 403);
  assert.deepEqual((await (await fetch(url)).json()).templates, []);
  f.user.companyId = 1;
  f.user.sub = 2;
  assert.deepEqual((await (await fetch(url)).json()).templates, []);
});
