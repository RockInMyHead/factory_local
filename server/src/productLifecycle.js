import plans from "../../shared/plans.json" with { type: "json" };
import { createHash } from "node:crypto";

export const DAY = 86400000;
export const CONSENT_VERSION = "2026-11-04";
export const STEPS = [
  "zone_created",
  "rack_created",
  "item_added",
  "search_used",
  "qr_opened",
];
const clientEvents = new Set([
  "search_used",
  "qr_opened",
  "qr_printed",
  "qr_downloaded",
  "upsell_shown",
  "upsell_clicked",
  "pricing_viewed",
  "trial_reminder_sent",
]);
const propertyValues = {
  object_type: ['rack','item'], method:['browser','usb'], format:['pdf','png','svg'],
  feature:['readonly','oneCIntegration','tracking','crm','employees','import'],
  action:['pay','request','pricing'], channel:['in_app'], days_left:[1,3],
};
export function initProductSchema(db) {
  // Additive tables only. Existing companies are never enrolled or modified here.
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_accounts (
      company_id INTEGER PRIMARY KEY, registered_at INTEGER NOT NULL,
      trial_ends_at INTEGER, plan TEXT, paid_until INTEGER, activated_at INTEGER,
      is_internal INTEGER NOT NULL DEFAULT 0, imported_count INTEGER NOT NULL DEFAULT 0,
      onboarding_hidden INTEGER NOT NULL DEFAULT 0, onboarding_collapsed INTEGER NOT NULL DEFAULT 0,
      name_prompt_done INTEGER NOT NULL DEFAULT 0, trial_expired_recorded INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS account_print_templates (
      user_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
      revision INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (user_id, company_id)
    );
    CREATE TABLE IF NOT EXISTS product_events (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, account_id INTEGER NOT NULL,
      warehouse_id TEXT, event TEXT NOT NULL, timestamp INTEGER NOT NULL, source TEXT NOT NULL,
      properties TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS product_events_account_time ON product_events(account_id,timestamp);
    CREATE TABLE IF NOT EXISTS product_consents (
      user_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0,
      changed_at INTEGER NOT NULL, version TEXT NOT NULL, unsubscribe_hash TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS product_email_tokens (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS product_email_deliveries (
      user_id INTEGER NOT NULL, kind TEXT NOT NULL, sent_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,kind)
    );
  `);
}
export function createProductLifecycle(db, { now = Date.now, localWarehouse = false } = {}) {
  const account = (id) =>
    db.prepare("SELECT * FROM product_accounts WHERE company_id=?").get(id);
  function record(
    user,
    event,
    properties = {},
    warehouseId = null,
    source = "web",
  ) {
    if (!user.companyId) return;
    db.prepare(
      "INSERT INTO product_events(user_id,account_id,warehouse_id,event,timestamp,source,properties) VALUES(?,?,?,?,?,?,?)",
    ).run(
      Number(user.sub ?? user.id),
      user.companyId,
      warehouseId,
      event,
      now(),
      source === "mobile" ? "mobile" : "web",
      JSON.stringify(properties),
    );
    const a = account(user.companyId);
    if (a && !a.activated_at) {
      const events = db
        .prepare(
          "SELECT event,timestamp FROM product_events WHERE account_id=? AND timestamp>=? AND timestamp<=?",
        )
        .all(user.companyId, a.registered_at, a.registered_at + 7 * DAY);
      const seen = new Set(events.map((e) => e.event));
      if (
        seen.has("rack_created") &&
        seen.has("item_added") &&
        (seen.has("search_used") || seen.has("qr_opened"))
      ) {
        db.prepare(
          "UPDATE product_accounts SET activated_at=? WHERE company_id=? AND activated_at IS NULL",
        ).run(now(), user.companyId);
      }
    }
    if (
      STEPS.includes(event) &&
      !db
        .prepare(
          "SELECT 1 FROM product_events WHERE account_id=? AND event='onboarding_step_completed' AND json_extract(properties,'$.step')=?",
        )
        .get(user.companyId, event)
    ) {
      record(
        user,
        "onboarding_step_completed",
        { step: event },
        warehouseId,
        source,
      );
    }
  }
  function status(companyId) {
    const a = localWarehouse ? null : account(companyId);
    const paid = !!(a?.plan && a.paid_until > now());
    const expired = !!(a?.trial_ends_at && a.trial_ends_at <= now() && !paid);
    const steps = companyId
      ? db
          .prepare(
            "SELECT DISTINCT event FROM product_events WHERE account_id=? AND event IN ('zone_created','rack_created','item_added','search_used','qr_opened')",
          )
          .all(companyId)
          .map((r) => r.event)
      : [];
    return {
      managed: !!a,
      plan: paid ? a.plan : null,
      paidUntil: a?.paid_until ?? null,
      trialEndsAt: a?.trial_ends_at ?? null,
      daysLeft: a?.trial_ends_at
        ? Math.max(0, Math.ceil((a.trial_ends_at - now()) / DAY))
        : null,
      readonly: expired,
      blockedFeatures:
        a?.trial_ends_at && !paid ? plans.trialBlockedFeatures : [],
      importRemaining:
        a?.trial_ends_at && !paid
          ? Math.max(0, plans.trialImportLimit - a.imported_count)
          : null,
      onboarding: {
        steps,
        hidden: !!a?.onboarding_hidden,
        collapsed: !!a?.onboarding_collapsed,
        namePromptDone: a ? !!a.name_prompt_done : true,
      },
      activatedAt: a?.activated_at ?? null,
      ...(!localWarehouse && { pricing: plans }),
    };
  }
  function enroll(user, consent, from) {
    db.transaction(() => {
      const t = now();
      db.prepare(
        "INSERT INTO product_accounts(company_id,registered_at,trial_ends_at) VALUES(?,?,?)",
      ).run(user.companyId, t, localWarehouse ? null : t + plans.trialDays * DAY);
      setConsent(user.sub ?? user.id, consent === true);
      record(user, "signup_completed", {
        marketing_consent: consent === true,
        from:
          typeof from === "string"
            ? from.replace(/[^a-z0-9_-]/gi, "").slice(0, 80)
            : "",
      });
      if (!localWarehouse) record(user, "trial_started", {
        trial_ends_at: t + plans.trialDays * DAY,
      });
      record(user, "warehouse_created", { is_default: true }, "room_main");
    })();
  }
  function setConsent(userId, enabled) {
    db.prepare(
      `INSERT INTO product_consents(user_id,enabled,changed_at,version) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,changed_at=excluded.changed_at,version=excluded.version`,
    ).run(userId, enabled ? 1 : 0, now(), CONSENT_VERSION);
  }
  function guard(req, res) {
    if (!req.user.companyId || req.user.role === "admin") return false;
    const s = status(req.user.companyId);
    if (!s.managed) return false;
    if (s.readonly && !account(req.user.companyId).trial_expired_recorded) {
      db.prepare(
        "UPDATE product_accounts SET trial_expired_recorded=1 WHERE company_id=?",
      ).run(req.user.companyId);
      record(req.user, "trial_expired");
    }
    const path = req.path;
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    const warehouseWrite =
      mutation &&
      /^\/api\/(warehouse|mobile\/item|tasks|director\/employees|tracking|integrations)/.test(
        path,
      );
    if (s.readonly && warehouseWrite) {
      record(
        req.user,
        "readonly_blocked_action",
        { action: path },
        null,
        path.includes("/mobile/") ? "mobile" : "web",
      );
      res
        .status(403)
        .json({
          code: "TRIAL_EXPIRED",
          error:
            "Пробный период закончился. Данные сохранены, выберите тариф, чтобы продолжить",
        });
      return true;
    }
    const feature =
      path.startsWith("/api/director/employees") && mutation
        ? "employees"
        : path.startsWith("/api/tracking")
          ? "tracking"
          : path.startsWith("/api/integrations/1c")
            ? "oneCIntegration"
            : null;
    if (feature && s.blockedFeatures.includes(feature)) {
      res
        .status(403)
        .json({
          code: "PAID_FEATURE",
          feature,
          error: "Доступно на тарифе 30 000 ₽/мес",
        });
      return true;
    }
    return false;
  }
  function recordSnapshot(
    user,
    before,
    after,
    method = "manual",
    source = "web",
  ) {
    const oldIds = (key) => new Set((before[key] ?? []).map((x) => x.id));
    for (const [key, event] of [
      ["shelves", "rack_created"],
      ["floorZones", "zone_created"],
      ["items", "item_added"],
      ["rooms", "warehouse_created"],
    ]) {
      const old = oldIds(key);
      for (const obj of after[key] ?? [])
        if (
          !old.has(obj.id) &&
          !(
            key === "rooms" &&
            obj.id === "room_main" &&
            db
              .prepare(
                "SELECT 1 FROM product_events WHERE account_id=? AND event='warehouse_created' AND warehouse_id='room_main'",
              )
              .get(user.companyId)
          )
        )
          record(
            user,
            event,
            event === "item_added"
              ? { method:method==="manual"&&obj.oneCId?"1c":method, qty: obj.quantity ?? 1 }
              : event === "zone_created"
                ? { zone_type: obj.kind }
                : event === "warehouse_created"
                  ? { is_default: false }
                  : {},
            obj.roomId ?? obj.id,
            source,
          );
    }
    for (const room of after.rooms ?? [])
      if (
        (before.rooms ?? []).some(
          (r) => r.id === room.id && r.name !== room.name,
        )
      )
        record(user, "warehouse_renamed", {}, room.id, source);
  }
  return { account, record, status, enroll, guard, setConsent, recordSnapshot, localWarehouse };
}
const printFieldKeys = new Set([
  "objectType", "objectId", "name", "qrValue", "company", "location",
  "dimensions", "quantity", "batchNumber", "weight", "contentsCount", "printedAt",
]);
const printElementKinds = new Set(["field", "qr", "text", "rect"]);
const printFontWeights = new Set(["400", "700", "900"]);
const printAlignments = new Set(["left", "center", "right"]);
const printNumber = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const printString = (value, max) => typeof value === "string" && value.length <= max;
const printId = value => printString(value, 160) && value.length > 0;
const distinctPrintIds = rows => new Set(rows.map(row => row?.id)).size === rows.length;

function checkPrintTemplates(templates, selectedId) {
  if (!Array.isArray(templates) || !templates.length || templates.length > 128 ||
      !distinctPrintIds(templates) || !printString(selectedId, 160) ||
      !templates.some(template => template?.id === selectedId)) return false;
  return templates.every(template => template && printId(template.id) &&
    printString(template.name, 256) && printNumber(template.paperWidthMm, 20, 210) &&
    printNumber(template.paperHeightMm, 15, 297) && Array.isArray(template.elements) &&
    template.elements.length <= 256 && distinctPrintIds(template.elements) &&
    template.elements.every(element => element && printId(element.id) &&
      printElementKinds.has(element.kind) && printNumber(element.x, 0, template.paperWidthMm) &&
      printNumber(element.y, 0, template.paperHeightMm) &&
      printNumber(element.width, 0.1, template.paperWidthMm) &&
      printNumber(element.height, 0.1, template.paperHeightMm) &&
      printNumber(element.fontSize, 1.8, 20) &&
      printFontWeights.has(element.fontWeight) && printAlignments.has(element.align) &&
      (element.fieldKey === undefined || printFieldKeys.has(element.fieldKey)) &&
      (element.kind !== "field" || printFieldKeys.has(element.fieldKey)) &&
      (element.text === undefined || printString(element.text, 5000))));
}

function installPrintTemplateRoutes(app, db, authMiddleware) {
  const account = req => [Number(req.user.sub ?? req.user.id), Number(req.user.companyId ?? 0)];
  const read = db.prepare("SELECT revision, payload FROM account_print_templates WHERE user_id=? AND company_id=?");
  const save = db.prepare(`
    INSERT INTO account_print_templates (user_id,company_id,revision,payload) VALUES (?,?,1,?)
    ON CONFLICT (user_id,company_id) DO UPDATE SET revision=account_print_templates.revision+1, payload=excluded.payload
      WHERE account_print_templates.revision=?
  `);
  const respond = (res, scope) => {
    res.set("Cache-Control", "private, no-store");
    const row = read.get(...scope);
    return res.json({ accountKey: scope.join(":"), revision: row?.revision ?? 0, ...(row ? JSON.parse(row.payload) : { templates: [], selectedId: "" }) });
  };
  app.get("/api/product/print-templates", authMiddleware, (req, res) => respond(res, account(req)));
  app.put("/api/product/print-templates", authMiddleware, (req, res) => {
    const scope = account(req);
    const { accountKey, revision, templates, selectedId } = req.body ?? {};
    if (accountKey !== scope.join(":")) return res.status(403).json({ error: "Аккаунт изменился" });
    if (!Number.isSafeInteger(revision) || revision < 0 || !checkPrintTemplates(templates, selectedId))
      return res.status(400).json({ error: "Проверьте параметры шаблонов" });
    // Persist only fields used to render the label.
    const normalized = templates.map(({ id, name, paperWidthMm, paperHeightMm, elements }) => ({
      id, name, paperWidthMm, paperHeightMm,
      elements: elements.map(({ id, kind, x, y, width, height, fieldKey, text, fontSize, fontWeight, align }) => ({
        id, kind, x, y, width, height, fieldKey, text, fontSize, fontWeight, align,
      })),
    }));
    const payload = JSON.stringify({ templates: normalized, selectedId });
    if (Buffer.byteLength(payload) > 1024 * 1024)
      return res.status(400).json({ error: "Слишком много данных в шаблонах" });
    // Revision zero may create a row. A stale nonzero revision must not create one.
    if (revision !== 0 && !read.get(...scope))
      return res.status(409).json({ error: "Шаблоны изменились в другом окне" });
    if (!save.run(...scope, payload, revision).changes)
      return res.status(409).json({ error: "Шаблоны изменились в другом окне" });
    return respond(res, scope);
  });
}

export function installProductRoutes(
  app,
  { db, product, authMiddleware, adminOnly, notifyRequest },
) {
  installPrintTemplateRoutes(app, db, authMiddleware);
  app.get("/api/product/status", authMiddleware, (req, res) =>
    res.json(product.status(req.user.companyId)),
  );
  app.post("/api/product/events", authMiddleware, (req, res) => {
    const { event, properties = {} } = req.body ?? {};
    if (!clientEvents.has(event))
      return res.status(400).json({ error: "Неизвестное событие" });
    const safe = Object.fromEntries(
      Object.entries(properties && typeof properties === "object" ? properties : {}).filter(
        ([k, v]) =>
          (k === 'has_result' && typeof v === 'boolean') || propertyValues[k]?.includes(v),
      ),
    );
    if (
      event === "trial_reminder_sent" &&
      (safe.channel !== "in_app" || ![1, 3].includes(safe.days_left))
    )
      return res.status(400).json({ error: "Неверное напоминание" });
    product.record(req.user, event, safe);
    res.json({ ok: true });
  });
  app.patch("/api/product/onboarding", authMiddleware, (req, res) => {
    const fields = {
      hidden: "onboarding_hidden",
      collapsed: "onboarding_collapsed",
      namePromptDone: "name_prompt_done",
    };
    for (const [key, col] of Object.entries(fields))
      if (typeof req.body?.[key] === "boolean")
        db.prepare(
          `UPDATE product_accounts SET ${col}=? WHERE company_id=?`,
        ).run(req.body[key] ? 1 : 0, req.user.companyId);
    if (req.body?.hidden === true)
      product.record(req.user, "onboarding_dismissed");
    res.json(product.status(req.user.companyId));
  });
  app.get("/api/product/consent", authMiddleware, (req, res) =>
    res.json({
      enabled: !!db
        .prepare("SELECT enabled FROM product_consents WHERE user_id=?")
        .get(req.user.sub)?.enabled,
    }),
  );
  app.put("/api/product/consent", authMiddleware, (req, res) => {
    product.setConsent(req.user.sub, req.body?.enabled === true);
    res.json({ ok: true });
  });
  app.get("/api/product/email-click/:token", (req, res) => {
    const hash = createHash("sha256").update(req.params.token).digest("hex");
    const row = db
      .prepare(
        "SELECT t.user_id,u.company_id FROM product_email_tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=?",
      )
      .get(hash);
    if (!row) return res.status(404).type("text").send("Ссылка не найдена");
    product.record(
      { id: row.user_id, companyId: row.company_id },
      "email_clicked",
    );
    res.redirect("/app");
  });
  app.get("/api/product/unsubscribe/:token", (req, res) => {
    const hash = createHash("sha256").update(req.params.token).digest("hex");
    const row = db
      .prepare("SELECT user_id FROM product_email_tokens WHERE hash=?")
      .get(hash);
    if (!row) return res.status(404).type("text").send("Ссылка не найдена");
    product.setConsent(row.user_id, false);
    res.type("text").send("Письма с подсказками по настройке отключены");
  });
  if (product.localWarehouse) return;
  app.get(
    "/api/admin/product-accounts",
    authMiddleware,
    adminOnly,
    (req, res) => {
      const from = Date.parse(String(req.query.from ?? "")) || 0,
        to = Date.parse(String(req.query.to ?? "")) || Date.now();
      const rows = db
        .prepare(
          "SELECT c.id,c.name,a.* FROM companies c LEFT JOIN product_accounts a ON a.company_id=c.id ORDER BY c.id DESC",
        )
        .all();
      const accounts = rows.map((a) => ({
        ...a,
        status: product.status(a.id),
      }));
      const cohort = rows.filter(
        (a) =>
          !a.is_internal &&
          a.registered_at >= from &&
          a.registered_at <= to &&
          a.registered_at + 7 * DAY <= Date.now(),
      );
      const events = db
        .prepare(
          "SELECT account_id,event,timestamp FROM product_events ORDER BY timestamp",
        )
        .all();
      const stages = [
        ["signup_completed"],
        ["rack_created"],
        ["item_added"],
        ["search_used", "qr_opened"],
        ["activated"],
        ["request_submitted"],
        ["payment_completed"],
      ];
      const funnel = stages.map((names) => {
        const times = cohort
          .flatMap((a) => {
            const t =
              names[0] === "activated"
                ? a.activated_at
                : events.find(
                    (e) => e.account_id === a.id && names.includes(e.event),
                  )?.timestamp;
            return t ? [t - a.registered_at] : [];
          })
          .sort((a, b) => a - b);
        return {
          step: names.join("/"),
          accounts: times.length,
          medianMs: times.length
            ? (times[Math.floor((times.length - 1) / 2)] +
                times[Math.floor(times.length / 2)]) /
              2
            : null,
        };
      });
      res.json({
        accounts,
        funnel,
        inactive: accounts
          .filter((a) => !a.is_internal && a.registered_at>=from && a.registered_at<=to && !a.activated_at)
          .map((a) => ({
            id: a.id,
            name: a.name,
            lastStep:
              events
                .filter((e) => e.account_id === a.id && STEPS.includes(e.event))
                .at(-1)?.event ?? "signup_completed",
          })),
      });
    },
  );
  app.put(
    "/api/admin/product-accounts/:id",
    authMiddleware,
    adminOnly,
    (req, res) => {
      const id = Number(req.params.id),
        b = req.body ?? {},
        old = product.account(id);
      if (!db.prepare("SELECT 1 FROM companies WHERE id=?").get(id))
        return res.status(404).json({ error: "Компания не найдена" });
      const plan =
        b.plan === null ? null : plans.plans.find((p) => p.id === b.plan)?.id;
      if (b.plan !== undefined && plan === undefined)
        return res.status(400).json({ error: "Неизвестный тариф" });
      for (const k of ["trialEndsAt", "paidUntil"])
        if (b[k] != null && (!Number.isFinite(b[k]) || b[k] < 0))
          return res.status(400).json({ error: "Некорректная дата" });
      db.prepare(
        "INSERT OR IGNORE INTO product_accounts(company_id,registered_at,name_prompt_done) VALUES(?,?,1)",
      ).run(id, Date.now());
      for (const [k, col] of Object.entries({
        trialEndsAt: "trial_ends_at",
        paidUntil: "paid_until",
        plan: "plan",
        isInternal: "is_internal",
      }))
        if (b[k] !== undefined)
          db.prepare(
            `UPDATE product_accounts SET ${col}=? WHERE company_id=?`,
          ).run(k === "isInternal" ? (b[k] ? 1 : 0) : b[k], id);
      if (
        plan &&
        b.paidUntil > Date.now() &&
        (!old || old.plan !== plan || old.paid_until !== b.paidUntil)
      )
        product.record({ ...req.user, companyId: id }, "payment_completed", {
          plan,
          amount: plans.plans.find((p) => p.id === plan).price,
          method: "manual",
        });
      res.json(product.status(id));
    },
  );
  app.post("/api/product/requests", authMiddleware, (req, res) => {
    const b = req.body ?? {},
      type = ["invoice", "1c", "plan"].includes(b.type) ? b.type : "plan";
    const name = String(b.name ?? "")
        .trim()
        .slice(0, 150),
      contact = String(b.email ?? b.phone ?? "")
        .trim()
        .slice(0, 200);
    if (!name || !contact)
      return res
        .status(400)
        .json({ error: "Укажите имя или организацию и контакт" });
    if (
      type === "invoice" &&
      (!/^\d{10}(\d{2})?$/.test(String(b.inn ?? "")) ||
        !plans.plans.some((p) => p.id === b.plan))
    )
      return res.status(400).json({ error: "Укажите ИНН и тариф" });
    const details = JSON.stringify(
      Object.fromEntries(
        [
          "type",
          "inn",
          "kpp",
          "plan",
          "phone",
          "configuration",
          "sku",
          "comment",
        ].map((k) => [k, String(b[k] ?? "").slice(0, 2000)]),
      ),
    );
    const result = db
      .prepare(
        "INSERT INTO proposal_requests(name,contact,company,needs) VALUES(?,?,?,?)",
      )
      .run(name, contact, String(b.company ?? name).slice(0, 200), details);
    product.record(req.user, "request_submitted", { type });
    if (type === "invoice")
      product.record(req.user, "payment_started", {
        plan: b.plan,
        method: "invoice",
      });
    notifyRequest?.({
      name,
      contact,
      company: name,
      task: details,
      id: result.lastInsertRowid,
    });
    res.json({ ok: true });
  });
}
