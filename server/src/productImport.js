import { randomUUID } from "node:crypto";
function slots(shelf, level) {
  return (
    Math.max(
      1,
      Number(shelf.slotColumnsByLevel?.[level] ?? shelf.slotColumns) ||
        Math.floor((shelf.width || 3.5) / 1),
    ) *
    Math.max(
      1,
      Number(shelf.slotRowsByLevel?.[level] ?? shelf.slotRows) ||
        Math.floor((shelf.depth || 1.2) / 1),
    )
  );
}
export function planImport(snapshot, rows, duplicate = "skip") {
  const next = structuredClone(snapshot),
    errors = [],
    added = [];
  let ok = 0;
  const occupied = (s, l, p) =>
    next.items.some(
      (i) =>
        i.shelfId === s &&
        !i.palletId &&
        !i.boxId &&
        (i.shelfLevel ?? 0) === l &&
        (i.shelfSlot ?? 0) === p,
    ) ||
    next.pallets.some(
      (i) => i.shelfId === s && i.shelfLevel === l && i.position === p,
    ) ||
    next.boxes.some(
      (i) =>
        i.shelfId === s &&
        !i.parentPalletId &&
        i.shelfLevel === l &&
        i.position === p,
    );
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index],
      line = Number(row.line) || index + 2;
    const fail = (reason) => errors.push({ line, reason });
    if (typeof row.name !== "string" || !row.name.trim()) {
      fail("не указано название");
      continue;
    }
    if (row.quantity === "" || row.quantity == null) {
      fail("не указано количество");
      continue;
    }
    const qty = Number(row.quantity);
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > 1000000000) {
      fail("количество должно быть целым числом ≥ 0");
      continue;
    }
    const sku = String(row.sku ?? "")
      .trim()
      .slice(0, 120);
    const exists = sku
      ? next.items.filter((i) => i.description === `Артикул: ${sku}`)
      : [];
    if (exists.length && duplicate === "skip") continue;
    if (exists.length && duplicate === "update") {
      if (exists.length !== 1) {
        fail(
          "артикул соответствует нескольким товарам; выберите «Добавить как новый»",
        );
        continue;
      }
      exists[0].quantity = qty;
      ok++;
      continue;
    }
    let shelf = null,
      level = 0,
      slot = 0;
    const address = String(row.address ?? "").trim();
    if (address) {
      const m = /^(.+?)\s*\/\s*ярус\s+(\d+)\s*\/\s*слот\s+(\d+)$/i.exec(
        address,
      );
      shelf = m ? next.shelves.find((s) => s.name === m[1].trim()) : null;
      if (
        !m ||
        !shelf ||
        (level = Number(m[2]) - 1) < 0 ||
        level >= shelf.beamTiers ||
        (slot = Number(m[3]) - 1) < 0 ||
        slot >= slots(shelf, level)
      ) {
        fail(`ячейка «${address.slice(0, 200)}» не найдена`);
        continue;
      }
      if (occupied(shelf.id, level, slot)) {
        fail(`ячейка «${address.slice(0, 200)}» занята`);
        continue;
      }
    } else {
      outer: for (const candidate of next.shelves) {
        for (let l = 0; l < candidate.beamTiers; l++)
          for (let p = 0; p < slots(candidate, l); p++)
            if (!occupied(candidate.id, l, p)) {
              shelf = candidate;
              level = l;
              slot = p;
              break outer;
            }
      }
    }
    const item = {
      id: `import-${randomUUID()}`,
      name: row.name.trim().slice(0, 200),
      description: sku ? `Артикул: ${sku}` : "",
      color: "#60a5fa",
      kind: "product",
      sizeW: 0.02,
      sizeD: 0.02,
      sizeH: 0.02,
      weightKg: 0,
      quantity: qty,
      palletId: null,
      boxId: null,
      shelfId: shelf?.id ?? null,
      shelfLevel: level,
      shelfSlot: slot,
      roomId: shelf?.roomId ?? next.rooms?.[0]?.id ?? "room_main",
      floorIndex: shelf?.floorIndex ?? 0,
      groundPosition: shelf ? null : [0, 0],
      layer: 0,
      position: 0,
      createdAt: new Date().toISOString(),
    };
    next.items.push(item);
    added.push(item);
    ok++;
  }
  return { snapshot: next, errors, ok, added };
}
