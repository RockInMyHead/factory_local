import { getLocationGrid, getLocationLabelId, isWarehouseLocationValid, parseWarehouseLocation, reconcileLocationLabel } from './warehouseLocations.js';
import { readWarehouseLabels, reconcileWarehouseLabels, parseWarehouseLabel, resolveWarehouseLabel } from './warehouseLabels.js';
/**
 * Склад в SQLite: стеллажи, палеты, товары, метаданные (счётчик id, слои, пресет).
 */

import {productionStockVersion,warehouseQuantity,assertProductionWarehouseSnapshot,assertProductionStockChange} from './productionWarehouseGuards.js';

export function initWarehouseSchema(db) {
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS employee_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      user_id INTEGER NOT NULL,
      user_login TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      target_name TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shelves (
      id TEXT PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT 'room_main',
      floor_index INTEGER NOT NULL DEFAULT 0,
      pos_x REAL NOT NULL,
      pos_y REAL NOT NULL,
      pos_z REAL NOT NULL,
      rotation REAL NOT NULL,
      beam_tiers INTEGER NOT NULL,
      level_height REAL NOT NULL,
      level_heights TEXT,
      level_load_limits TEXT,
      rack_type TEXT NOT NULL,
      width REAL NOT NULL,
      depth REAL NOT NULL DEFAULT 1.2,
      slot_columns INTEGER,
      slot_rows INTEGER,
      slot_columns_by_level TEXT,
      slot_rows_by_level TEXT
    );

    CREATE TABLE IF NOT EXISTS pallets (
      id TEXT PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT 'room_main',
      floor_index INTEGER NOT NULL DEFAULT 0,
      shelf_id TEXT,
      shelf_level INTEGER NOT NULL,
      position INTEGER NOT NULL,
      ground_x REAL,
      ground_z REAL,
      condition TEXT NOT NULL DEFAULT 'normal',
      size_w REAL NOT NULL DEFAULT 0.775,
      size_d REAL NOT NULL DEFAULT 1.2,
      size_h REAL NOT NULL DEFAULT 0.145,
      FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS boxes (
      id TEXT PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT 'room_main',
      floor_index INTEGER NOT NULL DEFAULT 0,
      shelf_id TEXT,
      shelf_level INTEGER NOT NULL,
      position INTEGER NOT NULL,
      ground_x REAL,
      ground_z REAL,
      size_w REAL NOT NULL,
      size_d REAL NOT NULL,
      size_h REAL NOT NULL,
      color TEXT NOT NULL,
      condition TEXT NOT NULL DEFAULT 'normal',
      parent_pallet_id TEXT, -- If the box is ON a pallet
      FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_pallet_id) REFERENCES pallets(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT 'room_main',
      floor_index INTEGER NOT NULL DEFAULT 0,
      pallet_id TEXT,
      box_id TEXT,
      shelf_id TEXT,
      shelf_level INTEGER NOT NULL DEFAULT 0,
      shelf_slot INTEGER NOT NULL DEFAULT 0,
      ground_x REAL,
      ground_z REAL,
      layer INTEGER NOT NULL,
      position INTEGER NOT NULL,
      size_w REAL NOT NULL,
      size_d REAL NOT NULL,
      size_h REAL NOT NULL,
      weight_kg REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (pallet_id) REFERENCES pallets(id) ON DELETE CASCADE,
      FOREIGN KEY (box_id) REFERENCES boxes(id) ON DELETE CASCADE,
      FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS item_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      user_name TEXT NOT NULL,
      delta INTEGER,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS warehouse_meta (
      company_id INTEGER NOT NULL REFERENCES companies(id),
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (company_id, key)
    );

  `);

  // Выносим CREATE INDEX в отдельный exec, чтобы он не мешал CREATE TABLE IF NOT EXISTS
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_name ON items(name)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_shelves_company ON shelves(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_pallets_company ON pallets(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_boxes_company ON boxes(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_company ON items(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_pallet ON items(pallet_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_box ON items(box_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_employee_actions_company ON employee_actions(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_employee_actions_user ON employee_actions(user_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_employee_actions_created ON employee_actions(created_at)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_employee_actions_company_created ON employee_actions(company_id, created_at DESC)'); } catch {}

  // migration for older DBs
  const ensureCompanyColumn = (table) => {
    const cols = db.prepare(`PRAGMA table_info('${table}')`).all().map((r) => r.name);
    if (!cols.includes('company_id')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN company_id INTEGER NOT NULL DEFAULT 1`);
    }
  };

  ensureCompanyColumn('shelves');
  ensureCompanyColumn('pallets');
  ensureCompanyColumn('boxes');
  ensureCompanyColumn('items');
  ensureCompanyColumn('warehouse_meta');
  const shelfCols = db.prepare("PRAGMA table_info('shelves')").all().map((r) => r.name);
  if (!shelfCols.includes('depth')) {
    db.exec("ALTER TABLE shelves ADD COLUMN depth REAL NOT NULL DEFAULT 1.2");
  }
  if (!shelfCols.includes('room_id')) {
    db.exec("ALTER TABLE shelves ADD COLUMN room_id TEXT NOT NULL DEFAULT 'room_main'");
  }
  if (!shelfCols.includes('floor_index')) {
    db.exec("ALTER TABLE shelves ADD COLUMN floor_index INTEGER NOT NULL DEFAULT 0");
  }
  if (!shelfCols.includes('level_heights')) {
    db.exec("ALTER TABLE shelves ADD COLUMN level_heights TEXT");
  }
  if (!shelfCols.includes('level_load_limits')) {
    db.exec("ALTER TABLE shelves ADD COLUMN level_load_limits TEXT");
  }
  if (!shelfCols.includes('slot_columns')) {
    db.exec("ALTER TABLE shelves ADD COLUMN slot_columns INTEGER");
  }
  if (!shelfCols.includes('slot_rows')) {
    db.exec("ALTER TABLE shelves ADD COLUMN slot_rows INTEGER");
  }
  if (!shelfCols.includes('slot_columns_by_level')) {
    db.exec("ALTER TABLE shelves ADD COLUMN slot_columns_by_level TEXT");
  }
  if (!shelfCols.includes('slot_rows_by_level')) {
    db.exec("ALTER TABLE shelves ADD COLUMN slot_rows_by_level TEXT");
  }
  const palletCols = db.prepare("PRAGMA table_info('pallets')").all().map((r) => r.name);
  if (!palletCols.includes('condition')) {
    db.exec("ALTER TABLE pallets ADD COLUMN condition TEXT NOT NULL DEFAULT 'normal'");
  }
  if (!palletCols.includes('size_w')) {
    db.exec("ALTER TABLE pallets ADD COLUMN size_w REAL NOT NULL DEFAULT 0.775");
  }
  if (!palletCols.includes('size_d')) {
    db.exec("ALTER TABLE pallets ADD COLUMN size_d REAL NOT NULL DEFAULT 1.2");
  }
  if (!palletCols.includes('size_h')) {
    db.exec("ALTER TABLE pallets ADD COLUMN size_h REAL NOT NULL DEFAULT 0.145");
  }
  if (!palletCols.includes('room_id')) {
    db.exec("ALTER TABLE pallets ADD COLUMN room_id TEXT NOT NULL DEFAULT 'room_main'");
  }
  if (!palletCols.includes('floor_index')) {
    db.exec("ALTER TABLE pallets ADD COLUMN floor_index INTEGER NOT NULL DEFAULT 0");
  }
  let boxCols = db.prepare("PRAGMA table_info('boxes')").all().map((r) => r.name);
  const boxSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='boxes'").get()?.sql || '';
  if (boxSql.includes('shelf_id TEXT NOT NULL') || !boxCols.includes('ground_x') || !boxCols.includes('ground_z')) {
    const existingBoxes = db.prepare('SELECT * FROM boxes').all();
    db.exec('ALTER TABLE boxes RENAME TO boxes__old');
    db.exec(`
      CREATE TABLE boxes (
        id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        shelf_id TEXT,
        shelf_level INTEGER NOT NULL,
        position INTEGER NOT NULL,
        ground_x REAL,
        ground_z REAL,
        size_w REAL NOT NULL,
        size_d REAL NOT NULL,
        size_h REAL NOT NULL,
        color TEXT NOT NULL,
        condition TEXT NOT NULL DEFAULT 'normal',
        parent_pallet_id TEXT,
        FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE,
        FOREIGN KEY (parent_pallet_id) REFERENCES pallets(id) ON DELETE SET NULL
      )
    `);
    const insertBox = db.prepare(`
      INSERT INTO boxes (id, company_id, name, shelf_id, shelf_level, position, ground_x, ground_z, size_w, size_d, size_h, color, condition, parent_pallet_id)
      VALUES (@id, @company_id, @name, @shelf_id, @shelf_level, @position, @ground_x, @ground_z, @size_w, @size_d, @size_h, @color, @condition, @parent_pallet_id)
    `);
    const txBoxes = db.transaction(() => {
      for (const row of existingBoxes) {
        insertBox.run({
          id: row.id,
          company_id: row.company_id || 1,
          name: row.name || '',
          shelf_id: row.shelf_id || null,
          shelf_level: row.shelf_level || 0,
          position: row.position || 0,
          ground_x: row.ground_x ?? null,
          ground_z: row.ground_z ?? null,
          size_w: row.size_w || 0.5,
          size_d: row.size_d || 0.5,
          size_h: row.size_h || 0.4,
          color: row.color || '#d97706',
          condition: row.condition === 'damaged' ? 'damaged' : 'normal',
          parent_pallet_id: row.parent_pallet_id || null,
        });
      }
    });
    txBoxes();
    db.exec('DROP TABLE boxes__old');
    boxCols = db.prepare("PRAGMA table_info('boxes')").all().map((r) => r.name);
  }
  if (!boxCols.includes('condition')) {
    db.exec("ALTER TABLE boxes ADD COLUMN condition TEXT NOT NULL DEFAULT 'normal'");
  }
  if (!boxCols.includes('room_id')) {
    db.exec("ALTER TABLE boxes ADD COLUMN room_id TEXT NOT NULL DEFAULT 'room_main'");
  }
  if (!boxCols.includes('floor_index')) {
    db.exec("ALTER TABLE boxes ADD COLUMN floor_index INTEGER NOT NULL DEFAULT 0");
  }
  const itemCols = db.prepare("PRAGMA table_info('items')").all().map((r) => r.name);
  if (!itemCols.includes('weight_kg')) {
    db.exec("ALTER TABLE items ADD COLUMN weight_kg REAL NOT NULL DEFAULT 0");
  }
  if (!itemCols.includes('box_id')) {
    try {
      db.exec("ALTER TABLE items ADD COLUMN box_id TEXT REFERENCES boxes(id) ON DELETE CASCADE");
    } catch (e) {
      // может уже существовать, игнорируем
    }
  }
  if (!itemCols.includes('quantity')) {
    db.exec("ALTER TABLE items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1");
  }
  if (!itemCols.includes('ground_x')) {
    db.exec("ALTER TABLE items ADD COLUMN ground_x REAL");
  }
  if (!itemCols.includes('ground_z')) {
    db.exec("ALTER TABLE items ADD COLUMN ground_z REAL");
  }
  if (!itemCols.includes('room_id')) {
    db.exec("ALTER TABLE items ADD COLUMN room_id TEXT NOT NULL DEFAULT 'room_main'");
  }
  if (!itemCols.includes('floor_index')) {
    db.exec("ALTER TABLE items ADD COLUMN floor_index INTEGER NOT NULL DEFAULT 0");
  }
  if (!itemCols.includes('shelf_id')) {
    db.exec("ALTER TABLE items ADD COLUMN shelf_id TEXT");
  }
  if (!itemCols.includes('shelf_level')) {
    db.exec("ALTER TABLE items ADD COLUMN shelf_level INTEGER NOT NULL DEFAULT 0");
  }
  if (!itemCols.includes('shelf_slot')) {
    db.exec("ALTER TABLE items ADD COLUMN shelf_slot INTEGER NOT NULL DEFAULT 0");
  }
  const itemForeignKeys = db.prepare("PRAGMA foreign_key_list('items')").all();
  if (itemForeignKeys.some((fk) => fk.table === 'boxes__old')) {
    const existingItems = db.prepare('SELECT * FROM items').all();
    db.pragma('foreign_keys = OFF');
    db.exec('DROP TABLE IF EXISTS items__rebuild');
    db.exec(`
      CREATE TABLE items__rebuild (
        id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT 'room_main',
        floor_index INTEGER NOT NULL DEFAULT 0,
        pallet_id TEXT,
        box_id TEXT,
        shelf_id TEXT,
        shelf_level INTEGER NOT NULL DEFAULT 0,
        shelf_slot INTEGER NOT NULL DEFAULT 0,
        ground_x REAL,
        ground_z REAL,
        layer INTEGER NOT NULL,
        position INTEGER NOT NULL,
        size_w REAL NOT NULL,
        size_d REAL NOT NULL,
        size_h REAL NOT NULL,
        weight_kg REAL NOT NULL DEFAULT 0,
        quantity INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (pallet_id) REFERENCES pallets(id) ON DELETE CASCADE,
        FOREIGN KEY (box_id) REFERENCES boxes(id) ON DELETE CASCADE,
        FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE
      )
    `);
    const insertItemRebuild = db.prepare(`
      INSERT INTO items__rebuild (id, company_id, name, description, color, room_id, floor_index, pallet_id, box_id, shelf_id, shelf_level, shelf_slot, ground_x, ground_z, layer, position, size_w, size_d, size_h, weight_kg, quantity, created_at)
      VALUES (@id, @company_id, @name, @description, @color, @room_id, @floor_index, @pallet_id, @box_id, @shelf_id, @shelf_level, @shelf_slot, @ground_x, @ground_z, @layer, @position, @size_w, @size_d, @size_h, @weight_kg, @quantity, @created_at)
    `);
    const txItems = db.transaction(() => {
      for (const row of existingItems) {
        insertItemRebuild.run({
          id: row.id,
          company_id: row.company_id || 1,
          name: row.name || '',
          description: row.description || '',
          color: row.color || '#3b82f6',
          room_id: row.room_id || 'room_main',
          floor_index: row.floor_index || 0,
          pallet_id: row.pallet_id || null,
          box_id: row.box_id || null,
          shelf_id: row.shelf_id || null,
          shelf_level: row.shelf_level || 0,
          shelf_slot: row.shelf_slot || 0,
          ground_x: row.ground_x ?? null,
          ground_z: row.ground_z ?? null,
          layer: row.layer || 0,
          position: row.position || 0,
          size_w: row.size_w || 0.2,
          size_d: row.size_d || 0.2,
          size_h: row.size_h || 0.25,
          weight_kg: row.weight_kg || 0,
          quantity: row.quantity ?? 1,
          created_at: row.created_at || new Date().toISOString(),
        });
      }
    });
    txItems();
    db.exec('DROP TABLE items');
    db.exec('ALTER TABLE items__rebuild RENAME TO items');
    db.pragma('foreign_keys = ON');
  }
  try { db.exec('UPDATE items SET quantity = 1 WHERE quantity IS NULL'); } catch {}
  const warehouseMetaSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='warehouse_meta'").get()?.sql || '';
  if (!warehouseMetaSql.includes('PRIMARY KEY (company_id, key)')) {
    const existingMeta = db.prepare(`
      SELECT COALESCE(company_id, 1) AS company_id, key, value
      FROM warehouse_meta
      GROUP BY COALESCE(company_id, 1), key
    `).all();
    db.exec('DROP TABLE IF EXISTS warehouse_meta');
    db.exec(`
      CREATE TABLE warehouse_meta (
        company_id INTEGER NOT NULL REFERENCES companies(id),
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (company_id, key)
      )
    `);
    const insMeta = db.prepare('INSERT INTO warehouse_meta (company_id, key, value) VALUES (?, ?, ?)');
    const txMeta = db.transaction(() => {
      for (const row of existingMeta) {
        insMeta.run(row.company_id || 1, row.key, row.value);
      }
    });
    txMeta();
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_meta_company_key ON warehouse_meta(company_id, key)');
  try { db.exec('UPDATE shelves SET company_id = 1 WHERE company_id IS NULL'); } catch {}
  try { db.exec('UPDATE pallets SET company_id = 1 WHERE company_id IS NULL'); } catch {}
  try { db.exec('UPDATE boxes SET company_id = 1 WHERE company_id IS NULL'); } catch {}
  try { db.exec('UPDATE items SET company_id = 1 WHERE company_id IS NULL'); } catch {}
  try { db.exec('UPDATE warehouse_meta SET company_id = 1 WHERE company_id IS NULL'); } catch {}

  ensureCompositeWarehousePrimaryKeys(db);
  ensurePalletsFloorSupport(db);
}

/** Floor pallets: nullable shelf_id + ground_x/ground_z (PATCH1 / ground placement). */
function ensurePalletsFloorSupport(db) {
  const palletCols = db.prepare("PRAGMA table_info('pallets')").all().map((r) => r.name);
  const palletSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='pallets'").get()?.sql || '';
  const needsRebuild =
    /shelf_id\s+TEXT\s+NOT\s+NULL/i.test(palletSql) ||
    !palletCols.includes('ground_x') ||
    !palletCols.includes('ground_z');
  if (!needsRebuild) return;

  const isScoped = /PRIMARY KEY\s*\(\s*company_id\s*,\s*id\s*\)/i.test(palletSql);
  const existing = db.prepare('SELECT * FROM pallets').all();
  const shelfKeys = new Set(
    db.prepare('SELECT company_id, id FROM shelves').all().map((r) => `${r.company_id}::${r.id}`)
  );

  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      db.exec('ALTER TABLE pallets RENAME TO pallets__old_floor');
      if (isScoped) {
        db.exec(`
          CREATE TABLE pallets (
            id TEXT NOT NULL,
            company_id INTEGER NOT NULL REFERENCES companies(id),
            name TEXT NOT NULL,
            room_id TEXT NOT NULL DEFAULT 'room_main',
            floor_index INTEGER NOT NULL DEFAULT 0,
            shelf_id TEXT,
            shelf_level INTEGER NOT NULL,
            position INTEGER NOT NULL,
            ground_x REAL,
            ground_z REAL,
            condition TEXT NOT NULL DEFAULT 'normal',
            size_w REAL NOT NULL DEFAULT 0.775,
            size_d REAL NOT NULL DEFAULT 1.2,
            size_h REAL NOT NULL DEFAULT 0.145,
            PRIMARY KEY (company_id, id),
            FOREIGN KEY (company_id, shelf_id) REFERENCES shelves(company_id, id) ON DELETE CASCADE
          )
        `);
      } else {
        db.exec(`
          CREATE TABLE pallets (
            id TEXT PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id),
            name TEXT NOT NULL,
            room_id TEXT NOT NULL DEFAULT 'room_main',
            floor_index INTEGER NOT NULL DEFAULT 0,
            shelf_id TEXT,
            shelf_level INTEGER NOT NULL,
            position INTEGER NOT NULL,
            ground_x REAL,
            ground_z REAL,
            condition TEXT NOT NULL DEFAULT 'normal',
            size_w REAL NOT NULL DEFAULT 0.775,
            size_d REAL NOT NULL DEFAULT 1.2,
            size_h REAL NOT NULL DEFAULT 0.145,
            FOREIGN KEY (shelf_id) REFERENCES shelves(id) ON DELETE CASCADE
          )
        `);
      }
      const insertPallet = db.prepare(`
        INSERT INTO pallets (
          id, company_id, name, room_id, floor_index, shelf_id, shelf_level, position,
          ground_x, ground_z, condition, size_w, size_d, size_h
        ) VALUES (
          @id, @company_id, @name, @room_id, @floor_index, @shelf_id, @shelf_level, @position,
          @ground_x, @ground_z, @condition, @size_w, @size_d, @size_h
        )
      `);
      for (const row of existing) {
        const companyId = row.company_id || 1;
        let shelfId = row.shelf_id != null && String(row.shelf_id) !== '' && String(row.shelf_id) !== 'null'
          ? String(row.shelf_id)
          : null;
        if (shelfId && !shelfKeys.has(`${companyId}::${shelfId}`)) shelfId = null;
        insertPallet.run({
          id: row.id,
          company_id: companyId,
          name: row.name || '',
          room_id: row.room_id || 'room_main',
          floor_index: row.floor_index || 0,
          shelf_id: shelfId,
          shelf_level: row.shelf_level || 0,
          position: row.position || 0,
          ground_x: row.ground_x ?? null,
          ground_z: row.ground_z ?? null,
          condition: row.condition === 'damaged' ? 'damaged' : 'normal',
          size_w: row.size_w || 0.775,
          size_d: row.size_d || 1.2,
          size_h: row.size_h || 0.145,
        });
      }
      db.exec('DROP TABLE pallets__old_floor');
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_pallets_company ON pallets(company_id)'); } catch {}
}

function ensureCompositeWarehousePrimaryKeys(db) {
  const shelfSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='shelves'").get()?.sql || '';
  const palletSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='pallets'").get()?.sql || '';
  const boxSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='boxes'").get()?.sql || '';
  const itemSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='items'").get()?.sql || '';
  const alreadyScoped =
    /PRIMARY KEY\s*\(\s*company_id\s*,\s*id\s*\)/i.test(shelfSql) &&
    /PRIMARY KEY\s*\(\s*company_id\s*,\s*id\s*\)/i.test(palletSql) &&
    /PRIMARY KEY\s*\(\s*company_id\s*,\s*id\s*\)/i.test(boxSql) &&
    /PRIMARY KEY\s*\(\s*company_id\s*,\s*id\s*\)/i.test(itemSql);
  if (alreadyScoped) return;

  const shelves = db.prepare('SELECT * FROM shelves').all();
  const pallets = db.prepare('SELECT * FROM pallets').all();
  const boxes = db.prepare('SELECT * FROM boxes').all();
  const items = db.prepare('SELECT * FROM items').all();

  db.pragma('foreign_keys = OFF');
  const tx = db.transaction(() => {
    db.exec(`
      DROP TABLE IF EXISTS items__scoped;
      DROP TABLE IF EXISTS boxes__scoped;
      DROP TABLE IF EXISTS pallets__scoped;
      DROP TABLE IF EXISTS shelves__scoped;

      CREATE TABLE shelves__scoped (
        id TEXT NOT NULL,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT 'room_main',
        floor_index INTEGER NOT NULL DEFAULT 0,
        pos_x REAL NOT NULL,
        pos_y REAL NOT NULL,
        pos_z REAL NOT NULL,
        rotation REAL NOT NULL,
        beam_tiers INTEGER NOT NULL,
        level_height REAL NOT NULL,
        level_heights TEXT,
        level_load_limits TEXT,
        rack_type TEXT NOT NULL,
        width REAL NOT NULL,
        depth REAL NOT NULL DEFAULT 1.2,
        slot_columns INTEGER,
        slot_rows INTEGER,
        slot_columns_by_level TEXT,
        slot_rows_by_level TEXT,
        PRIMARY KEY (company_id, id)
      );

      CREATE TABLE pallets__scoped (
        id TEXT NOT NULL,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT 'room_main',
        floor_index INTEGER NOT NULL DEFAULT 0,
        shelf_id TEXT,
        shelf_level INTEGER NOT NULL,
        position INTEGER NOT NULL,
        ground_x REAL,
        ground_z REAL,
        condition TEXT NOT NULL DEFAULT 'normal',
        size_w REAL NOT NULL DEFAULT 0.775,
        size_d REAL NOT NULL DEFAULT 1.2,
        size_h REAL NOT NULL DEFAULT 0.145,
        PRIMARY KEY (company_id, id),
        FOREIGN KEY (company_id, shelf_id) REFERENCES shelves__scoped(company_id, id) ON DELETE CASCADE
      );

      CREATE TABLE boxes__scoped (
        id TEXT NOT NULL,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT 'room_main',
        floor_index INTEGER NOT NULL DEFAULT 0,
        shelf_id TEXT,
        shelf_level INTEGER NOT NULL,
        position INTEGER NOT NULL,
        ground_x REAL,
        ground_z REAL,
        size_w REAL NOT NULL,
        size_d REAL NOT NULL,
        size_h REAL NOT NULL,
        color TEXT NOT NULL,
        condition TEXT NOT NULL DEFAULT 'normal',
        parent_pallet_id TEXT,
        PRIMARY KEY (company_id, id),
        FOREIGN KEY (company_id, shelf_id) REFERENCES shelves__scoped(company_id, id) ON DELETE CASCADE,
        FOREIGN KEY (company_id, parent_pallet_id) REFERENCES pallets__scoped(company_id, id) ON DELETE SET NULL
      );

      CREATE TABLE items__scoped (
        id TEXT NOT NULL,
        company_id INTEGER NOT NULL REFERENCES companies(id),
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT 'room_main',
        floor_index INTEGER NOT NULL DEFAULT 0,
        pallet_id TEXT,
        box_id TEXT,
        shelf_id TEXT,
        shelf_level INTEGER NOT NULL DEFAULT 0,
        shelf_slot INTEGER NOT NULL DEFAULT 0,
        ground_x REAL,
        ground_z REAL,
        layer INTEGER NOT NULL,
        position INTEGER NOT NULL,
        size_w REAL NOT NULL,
        size_d REAL NOT NULL,
        size_h REAL NOT NULL,
        weight_kg REAL NOT NULL DEFAULT 0,
        quantity INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (company_id, id),
        FOREIGN KEY (company_id, pallet_id) REFERENCES pallets__scoped(company_id, id) ON DELETE CASCADE,
        FOREIGN KEY (company_id, box_id) REFERENCES boxes__scoped(company_id, id) ON DELETE CASCADE,
        FOREIGN KEY (company_id, shelf_id) REFERENCES shelves__scoped(company_id, id) ON DELETE CASCADE
      );
    `);

    const insertShelf = db.prepare(`
      INSERT OR IGNORE INTO shelves__scoped
      (id, company_id, name, room_id, floor_index, pos_x, pos_y, pos_z, rotation, beam_tiers, level_height, level_heights, level_load_limits, rack_type, width, depth, slot_columns, slot_rows, slot_columns_by_level, slot_rows_by_level)
      VALUES (@id, @company_id, @name, @room_id, @floor_index, @pos_x, @pos_y, @pos_z, @rotation, @beam_tiers, @level_height, @level_heights, @level_load_limits, @rack_type, @width, @depth, @slot_columns, @slot_rows, @slot_columns_by_level, @slot_rows_by_level)
    `);
    const insertPallet = db.prepare(`
      INSERT OR IGNORE INTO pallets__scoped
      (id, company_id, name, room_id, floor_index, shelf_id, shelf_level, position, ground_x, ground_z, condition, size_w, size_d, size_h)
      VALUES (@id, @company_id, @name, @room_id, @floor_index, @shelf_id, @shelf_level, @position, @ground_x, @ground_z, @condition, @size_w, @size_d, @size_h)
    `);
    const insertBox = db.prepare(`
      INSERT OR IGNORE INTO boxes__scoped
      (id, company_id, name, room_id, floor_index, shelf_id, shelf_level, position, ground_x, ground_z, size_w, size_d, size_h, color, condition, parent_pallet_id)
      VALUES (@id, @company_id, @name, @room_id, @floor_index, @shelf_id, @shelf_level, @position, @ground_x, @ground_z, @size_w, @size_d, @size_h, @color, @condition, @parent_pallet_id)
    `);
    const insertItem = db.prepare(`
      INSERT OR IGNORE INTO items__scoped
      (id, company_id, name, description, color, room_id, floor_index, pallet_id, box_id, shelf_id, shelf_level, shelf_slot, ground_x, ground_z, layer, position, size_w, size_d, size_h, weight_kg, quantity, created_at)
      VALUES (@id, @company_id, @name, @description, @color, @room_id, @floor_index, @pallet_id, @box_id, @shelf_id, @shelf_level, @shelf_slot, @ground_x, @ground_z, @layer, @position, @size_w, @size_d, @size_h, @weight_kg, @quantity, @created_at)
    `);

    for (const row of shelves) {
      insertShelf.run({
        id: row.id,
        company_id: row.company_id || 1,
        name: row.name || '',
        room_id: row.room_id || 'room_main',
        floor_index: row.floor_index || 0,
        pos_x: row.pos_x || 0,
        pos_y: row.pos_y || 0,
        pos_z: row.pos_z || 0,
        rotation: row.rotation || 0,
        beam_tiers: row.beam_tiers || 1,
        level_height: row.level_height || 1.8,
        level_heights: JSON.stringify(normalizeShelfLevelHeightsForDb(row.level_heights, row.beam_tiers, row.level_height)),
        level_load_limits: JSON.stringify(normalizeShelfLevelLoadsForDb(row.level_load_limits, row.beam_tiers, row.rack_type)),
        rack_type: row.rack_type || 'r1300',
        width: row.width || 3.5,
        depth: row.depth || 1.2,
        slot_columns: normalizeShelfSlotAxisForDb(row.slot_columns),
        slot_rows: normalizeShelfSlotAxisForDb(row.slot_rows),
        slot_columns_by_level: JSON.stringify(normalizeShelfSlotAxisListForDb(row.slot_columns_by_level, row.beam_tiers)),
        slot_rows_by_level: JSON.stringify(normalizeShelfSlotAxisListForDb(row.slot_rows_by_level, row.beam_tiers)),
      });
    }
    for (const row of pallets) {
      const rawShelf = row.shelf_id != null && String(row.shelf_id) !== '' && String(row.shelf_id) !== 'null'
        ? String(row.shelf_id)
        : null;
      insertPallet.run({
        id: row.id,
        company_id: row.company_id || 1,
        name: row.name || '',
        room_id: row.room_id || 'room_main',
        floor_index: row.floor_index || 0,
        shelf_id: rawShelf,
        shelf_level: row.shelf_level || 0,
        position: row.position || 0,
        ground_x: row.ground_x ?? null,
        ground_z: row.ground_z ?? null,
        condition: row.condition === 'damaged' ? 'damaged' : 'normal',
        size_w: row.size_w || 0.775,
        size_d: row.size_d || 1.2,
        size_h: row.size_h || 0.145,
      });
    }
    for (const row of boxes) {
      insertBox.run({
        id: row.id,
        company_id: row.company_id || 1,
        name: row.name || '',
        room_id: row.room_id || 'room_main',
        floor_index: row.floor_index || 0,
        shelf_id: row.shelf_id || null,
        shelf_level: row.shelf_level || 0,
        position: row.position || 0,
        ground_x: row.ground_x ?? null,
        ground_z: row.ground_z ?? null,
        size_w: row.size_w || 0.5,
        size_d: row.size_d || 0.5,
        size_h: row.size_h || 0.4,
        color: row.color || '#d97706',
        condition: row.condition === 'damaged' ? 'damaged' : 'normal',
        parent_pallet_id: row.parent_pallet_id || null,
      });
    }
    for (const row of items) {
      insertItem.run({
        id: row.id,
        company_id: row.company_id || 1,
        name: row.name || '',
        description: row.description || '',
        color: row.color || '#3b82f6',
        room_id: row.room_id || 'room_main',
        floor_index: row.floor_index || 0,
        pallet_id: row.pallet_id || null,
        box_id: row.box_id || null,
        shelf_id: row.shelf_id || null,
        shelf_level: row.shelf_level || 0,
        shelf_slot: row.shelf_slot || 0,
        ground_x: row.ground_x ?? null,
        ground_z: row.ground_z ?? null,
        layer: row.layer || 0,
        position: row.position || 0,
        size_w: row.size_w || 0.2,
        size_d: row.size_d || 0.2,
        size_h: row.size_h || 0.25,
        weight_kg: row.weight_kg || 0,
        quantity: row.quantity ?? 1,
        created_at: row.created_at || new Date().toISOString(),
      });
    }

    db.exec(`
      DROP TABLE items;
      DROP TABLE boxes;
      DROP TABLE pallets;
      DROP TABLE shelves;
      ALTER TABLE shelves__scoped RENAME TO shelves;
      ALTER TABLE pallets__scoped RENAME TO pallets;
      ALTER TABLE boxes__scoped RENAME TO boxes;
      ALTER TABLE items__scoped RENAME TO items;
    `);
  });
  try {
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_name ON items(name)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_shelves_company ON shelves(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_pallets_company ON pallets(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_boxes_company ON boxes(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_company ON items(company_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_pallet ON items(company_id, pallet_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_items_box ON items(company_id, box_id)'); } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_employee_actions_company_created ON employee_actions(company_id, created_at DESC)'); } catch {}
}

function normalizeShelfLevelHeightsForDb(levelHeights, beamTiers, levelHeight) {
  const tiers = Math.max(1, Math.min(14, Math.floor(Number(beamTiers) || 1)));
  const fallback = Math.min(3.5, Math.max(0.55, Number(levelHeight) || 1.8));
  let parsed = [];
  if (Array.isArray(levelHeights)) {
    parsed = levelHeights;
  } else if (typeof levelHeights === 'string' && levelHeights.trim()) {
    try {
      const value = JSON.parse(levelHeights);
      parsed = Array.isArray(value) ? value : [];
    } catch {
      parsed = [];
    }
  }
  return Array.from({ length: tiers }, (_, index) => {
    const value = Number(parsed[index]);
    return Math.min(3.5, Math.max(0.55, Number.isFinite(value) && value > 0 ? value : fallback));
  });
}

const RACK_LOAD_LIMITS_KG = {
  r1300: 1300,
  r1550: 1550,
  r1850: 1850,
  r2200: 2200,
};

function normalizeShelfLevelLoadsForDb(levelLoadLimits, beamTiers, rackType) {
  const tiers = Math.max(1, Math.min(14, Math.floor(Number(beamTiers) || 1)));
  const fallback = RACK_LOAD_LIMITS_KG[rackType] || RACK_LOAD_LIMITS_KG.r1300;
  let parsed = [];
  if (Array.isArray(levelLoadLimits)) {
    parsed = levelLoadLimits;
  } else if (typeof levelLoadLimits === 'string' && levelLoadLimits.trim()) {
    try {
      const value = JSON.parse(levelLoadLimits);
      parsed = Array.isArray(value) ? value : [];
    } catch {
      parsed = [];
    }
  }
  return Array.from({ length: tiers }, (_, index) => {
    const value = Math.round(Number(parsed[index]));
    return Math.min(10000, Math.max(100, Number.isFinite(value) && value > 0 ? value : fallback));
  });
}

function normalizeShelfSlotAxisForDb(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(24, Math.max(1, n)) : null;
}

function normalizeShelfSlotAxisListForDb(values, beamTiers) {
  const tiers = Math.max(1, Math.min(14, Math.floor(Number(beamTiers) || 1)));
  let parsed = [];
  if (Array.isArray(values)) {
    parsed = values;
  } else if (typeof values === 'string' && values.trim()) {
    try {
      const value = JSON.parse(values);
      parsed = Array.isArray(value) ? value : [];
    } catch {
      parsed = [];
    }
  }
  return Array.from({ length: tiers }, (_, index) => normalizeShelfSlotAxisForDb(parsed[index]));
}

function getShelfTotalHeightFromRow(row) {
  return normalizeShelfLevelHeightsForDb(row?.level_heights, row?.beam_tiers, row?.level_height).reduce((sum, h) => sum + h, 0);
}

function tierConflict(message) {
  return Object.assign(new Error(message), { code: 'TIER_CONFLICT' });
}

function readRemovedLevels(value, tiers) {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(level => Number.isInteger(level) && level >= 0 && level < tiers))]
    .slice(0, Math.max(0, tiers - 1));
}

export function rowToShelf(row) {
  return {
    id: row.id,
    name: row.name,
    roomId: row.room_id || 'room_main',
    floorIndex: Number(row.floor_index) || 0,
    position: [row.pos_x, row.pos_y, row.pos_z],
    rotation: row.rotation,
    beamTiers: row.beam_tiers,
    levelHeight: row.level_height,
    levelHeights: normalizeShelfLevelHeightsForDb(row.level_heights, row.beam_tiers, row.level_height),
    levelLoadLimitsKg: normalizeShelfLevelLoadsForDb(row.level_load_limits, row.beam_tiers, row.rack_type),
    rackType: row.rack_type,
    width: row.width,
    depth: row.depth ?? 1.2,
    slotColumns: normalizeShelfSlotAxisForDb(row.slot_columns) ?? undefined,
    slotRows: normalizeShelfSlotAxisForDb(row.slot_rows) ?? undefined,
    slotColumnsByLevel: normalizeShelfSlotAxisListForDb(row.slot_columns_by_level, row.beam_tiers),
    slotRowsByLevel: normalizeShelfSlotAxisListForDb(row.slot_rows_by_level, row.beam_tiers),
  };
}

export function rowToPallet(row) {
  return {
    id: row.id,
    name: row.name,
    shelfId: row.shelf_id ?? null,
    roomId: row.room_id || 'room_main',
    floorIndex: Number(row.floor_index) || 0,
    shelfLevel: row.shelf_level,
    position: row.position,
    groundPosition:
      row.ground_x !== null && row.ground_x !== undefined && row.ground_z !== null && row.ground_z !== undefined
        ? [row.ground_x, row.ground_z]
        : null,
    condition: row.condition === 'damaged' ? 'damaged' : 'normal',
    sizeW: row.size_w ?? 0.775,
    sizeD: row.size_d ?? 1.2,
    sizeH: row.size_h ?? 0.145,
  };
}

export function rowToBox(row) {
  return {
    id: row.id,
    name: row.name,
    shelfId: row.shelf_id ?? null,
    roomId: row.room_id || 'room_main',
    floorIndex: Number(row.floor_index) || 0,
    shelfLevel: row.shelf_level,
    position: row.position,
    groundPosition:
      row.ground_x !== null && row.ground_x !== undefined && row.ground_z !== null && row.ground_z !== undefined
        ? [row.ground_x, row.ground_z]
        : null,
    sizeW: row.size_w,
    sizeD: row.size_d,
    sizeH: row.size_h,
    color: row.color,
    condition: row.condition === 'damaged' ? 'damaged' : 'normal',
    parentPalletId: row.parent_pallet_id,
  };
}

export function rowToItem(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    color: row.color,
    roomId: row.room_id || 'room_main',
    floorIndex: Number(row.floor_index) || 0,
    palletId: row.pallet_id,
    boxId: row.box_id,
    shelfId: row.shelf_id,
    shelfLevel: row.shelf_level ?? 0,
    shelfSlot: row.shelf_slot ?? 0,
    groundPosition:
      row.ground_x !== null && row.ground_x !== undefined && row.ground_z !== null && row.ground_z !== undefined
        ? [row.ground_x, row.ground_z]
        : null,
    layer: row.layer,
    position: row.position,
    sizeW: row.size_w,
    sizeD: row.size_d,
    sizeH: row.size_h,
    weightKg: row.weight_kg ?? 0,
    quantity: row.quantity ?? 1,
    createdAt: row.created_at,
  };
}

function nextIdFromIds(rows) {
  let m = 0;
  for (const row of rows) {
    const id = row.id;
    if (typeof id !== 'string') continue;
    const match = /^obj_(\d+)$/.exec(id);
    if (match) m = Math.max(m, parseInt(match[1], 10));
  }
  return m + 1;
}

export function getWarehouseState(db, companyId) {
  if (!companyId) return null;

  const shelfRows = db.prepare('SELECT * FROM shelves WHERE company_id = ? ORDER BY id').all(companyId);
  const palletRows = db.prepare('SELECT * FROM pallets WHERE company_id = ? ORDER BY id').all(companyId);
  const boxRows = db.prepare(`SELECT * FROM boxes WHERE company_id = ? ORDER BY id`).all(companyId);
  let itemRows = [];

  const palletIds = palletRows.map(r => r.id);
  const boxIds = boxRows.map(r => r.id);

  const itemParts = [];
  const itemArgs = [];

  if (palletIds.length > 0) {
    itemParts.push(`pallet_id IN (${palletIds.map(() => '?').join(',')})`);
    itemArgs.push(...palletIds);
  }
  if (boxIds.length > 0) {
    itemParts.push(`box_id IN (${boxIds.map(() => '?').join(',')})`);
    itemArgs.push(...boxIds);
  }

  itemParts.push('(pallet_id IS NULL AND box_id IS NULL)');
  itemRows = db.prepare(`SELECT * FROM items WHERE company_id = ? AND (${itemParts.join(' OR ')}) ORDER BY id`).all(companyId, ...itemArgs);

  const shelves = shelfRows.map(rowToShelf);
  const pallets = palletRows.map(rowToPallet);
  const boxes = boxRows.map(rowToBox);
  const items = itemRows.map(rowToItem);

  const metaRows = db.prepare('SELECT key, value FROM warehouse_meta WHERE company_id = ?').all(companyId);
  const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));

  let layerAddTargetByPallet = {};
  try {
    layerAddTargetByPallet = JSON.parse(meta.layer_add_targets || '{}');
  } catch {
    layerAddTargetByPallet = {};
  }

  let pendingItemDims = null;
  try {
    pendingItemDims = meta.pending_item_dims ? JSON.parse(meta.pending_item_dims) : null;
  } catch {
    pendingItemDims = null;
  }

  let floorZones = [];
  try {
    floorZones = meta.floor_zones ? JSON.parse(meta.floor_zones) : [];
    if (!Array.isArray(floorZones)) floorZones = [];
  } catch {
    floorZones = [];
  }

  let floorPlan = null;
  try {
    floorPlan = meta.floor_plan ? JSON.parse(meta.floor_plan) : null;
  } catch {
    floorPlan = null;
  }

  let rooms = null;
  try {
    rooms = meta.rooms ? JSON.parse(meta.rooms) : null;
    if (!Array.isArray(rooms)) rooms = null;
  } catch {
    rooms = null;
  }

  let sceneObjects = [];
  try {
    sceneObjects = meta.scene_objects ? JSON.parse(meta.scene_objects) : [];
    if (!Array.isArray(sceneObjects)) sceneObjects = [];
  } catch {
    sceneObjects = [];
  }

  let warehouse2DPlans = {};
  try {
    warehouse2DPlans = meta.warehouse_2d_plans ? JSON.parse(meta.warehouse_2d_plans) : {};
    if (!warehouse2DPlans || typeof warehouse2DPlans !== 'object' || Array.isArray(warehouse2DPlans)) {
      warehouse2DPlans = {};
    }
  } catch {
    warehouse2DPlans = {};
  }

  const inferredNext = nextIdFromIds([...shelfRows, ...palletRows, ...boxRows, ...itemRows]);
  const labels = readWarehouseLabels(db, companyId, meta.object_labels ?? null);
  const locations = JSON.parse(meta.shelf_locations || '{}');
  const objectLinks = JSON.parse(meta.object_onec_ids || '{}');
  for (const shelf of shelves) {
    const location = locations[shelf.id];
    shelf.removedLevels = readRemovedLevels(location?.removedLevels, shelf.beamTiers);
    shelf.labelId = labels.shelf[shelf.id];
    shelf.locationLabelId = getLocationLabelId(shelf.labelId, location);
  }
  for (const pallet of pallets) pallet.labelId = labels.pallet[pallet.id];
  for (const row of [...shelves, ...pallets, ...boxes]) row.oneCId = objectLinks[row.id] || '';
  const itemOneCIds = JSON.parse(meta.item_onec_ids || '{}');
  const tierHistory = JSON.parse(meta.removed_tier_history || '{}');
  for (const shelf of shelves) shelf.removedTierHistory = tierHistory[shelf.id] ?? [];
  const batches = JSON.parse(meta.item_batch_numbers || '{}');
  const hiddenForSales = new Set(JSON.parse(meta.item_hidden_for_sales || '[]'));
  const pendingPlacements = JSON.parse(meta.pending_item_placements || '{}');
  for (const item of items) {
    item.oneCId = typeof itemOneCIds[item.id] === 'string' ? itemOneCIds[item.id] : '';
    item.batchNumber = typeof batches[item.id] === 'string' ? batches[item.id] : '';
    item.hiddenForSales = hiddenForSales.has(item.id);
    if (!item.boxId && !item.palletId && !item.shelfId && !item.groundPosition && Array.isArray(pendingPlacements[item.id])) item.pendingPlacement = pendingPlacements[item.id];
  }

  const storedNext = Math.max(1, parseInt(meta.next_obj_id || '1', 10) || 1);
  const nextId = Math.max(storedNext, inferredNext);
  const clientSavedAt = Math.max(0, Number(meta.client_saved_at) || 0);

  return {
    shelves,
    pallets,
    boxes,
    items,
    layerAddTargetByPallet,
    nextId,
    pendingItemDims,
    floorZones,
    floorPlan,
    rooms,
    activeRoomId: meta.active_room_id || null,
    activeFloorIndex: Number.isFinite(Number(meta.active_floor_index)) ? Number(meta.active_floor_index) : 0,
    sceneObjects,
    warehouse2DPlans,
    clientSavedAt,
    revision: Number(meta.state_revision || 0),
    productionStockVersion:productionStockVersion(db,companyId),
  };
}

export function getWarehouseSalesItems(db, companyId) {
  return getWarehouseState(db, companyId)?.items.filter(item => !item.hiddenForSales) ?? [];
}

export function saveWarehouseState(db, companyId, body) {
  if (!companyId) return;

  const uniqueById = (rows) => {
    const map = new Map();
    for (const row of rows) {
      if (!row || row.id == null) continue;
      map.set(String(row.id), row);
    }
    return [...map.values()];
  };

  const shelves = uniqueById(Array.isArray(body.shelves) ? body.shelves : []);
  const pallets = uniqueById(Array.isArray(body.pallets) ? body.pallets : []);
  const boxes = uniqueById(Array.isArray(body.boxes) ? body.boxes : []);
  const items = uniqueById(Array.isArray(body.items) ? body.items : []).map(item=>({...item,quantity:warehouseQuantity(item.quantity)}));

  const shelfIdSet = new Set(shelves.map((s) => String(s.id)));
  const palletIdSet = new Set(pallets.map((p) => String(p.id)));
  const boxIdSet = new Set(boxes.map((b) => String(b.id)));
  const shelfById = new Map(shelves.map((s) => [String(s.id), s]));
  const palletById = new Map(pallets.map((p) => [String(p.id), p]));
  const boxById = new Map(boxes.map((b) => [String(b.id), b]));
  const resolveFk = (value, allowed) => {
    if (value == null || value === '') return null;
    const id = String(value);
    if (id === 'null' || id === 'undefined') return null;
    return allowed.has(id) ? id : null;
  };

  const layerAddTargetByPallet =
    body.layerAddTargetByPallet && typeof body.layerAddTargetByPallet === 'object'
      ? body.layerAddTargetByPallet
      : {};
  const nextId = Number(body.nextId) >= 1 ? Math.floor(body.nextId) : 1;
  const pendingItemDims =
    body.pendingItemDims &&
    typeof body.pendingItemDims === 'object' &&
    typeof body.pendingItemDims.sizeW === 'number'
      ? body.pendingItemDims
      : { sizeW: 0.2, sizeD: 0.2, sizeH: 0.25 };

  const floorZones = Array.isArray(body.floorZones) ? body.floorZones : [];
  const rooms = Array.isArray(body.rooms) ? body.rooms : [{ id: 'room_main', name: 'Основное помещение', floors: 1 }];
  const activeRoomId = typeof body.activeRoomId === 'string' ? body.activeRoomId : rooms[0]?.id || 'room_main';
  const activeFloorIndex = Math.max(0, Math.floor(Number(body.activeFloorIndex) || 0));
  const sceneObjects = Array.isArray(body.sceneObjects) ? body.sceneObjects : [];
  const warehouse2DPlans =
    body.warehouse2DPlans && typeof body.warehouse2DPlans === 'object' && !Array.isArray(body.warehouse2DPlans)
      ? body.warehouse2DPlans
      : {};
  const clientSavedAt = Math.max(0, Math.floor(Number(body.clientSavedAt) || Date.now()));
  const floorPlan =
    body.floorPlan && typeof body.floorPlan === 'object'
      ? {
          width: Number(body.floorPlan.width) || 40,
          depth: Number(body.floorPlan.depth) || 40,
          centerX: Number(body.floorPlan.centerX) || 0,
          centerZ: Number(body.floorPlan.centerZ) || 0,
        }
      : { width: 40, depth: 40, centerX: 0, centerZ: 0 };

  const insShelf = db.prepare(`
    INSERT INTO shelves (id, company_id, name, room_id, floor_index, pos_x, pos_y, pos_z, rotation, beam_tiers, level_height, level_heights, level_load_limits, rack_type, width, depth, slot_columns, slot_rows, slot_columns_by_level, slot_rows_by_level)
    VALUES (@id, @company_id, @name, @room_id, @floor_index, @pos_x, @pos_y, @pos_z, @rotation, @beam_tiers, @level_height, @level_heights, @level_load_limits, @rack_type, @width, @depth, @slot_columns, @slot_rows, @slot_columns_by_level, @slot_rows_by_level)
  `);
  const insPallet = db.prepare(`
    INSERT INTO pallets (id, company_id, name, room_id, floor_index, shelf_id, shelf_level, position, ground_x, ground_z, condition, size_w, size_d, size_h)
    VALUES (@id, @company_id, @name, @room_id, @floor_index, @shelf_id, @shelf_level, @position, @ground_x, @ground_z, @condition, @size_w, @size_d, @size_h)
  `);
  const insBox = db.prepare(`
    INSERT INTO boxes (id, company_id, name, room_id, floor_index, shelf_id, shelf_level, position, ground_x, ground_z, size_w, size_d, size_h, color, condition, parent_pallet_id)
    VALUES (@id, @company_id, @name, @room_id, @floor_index, @shelf_id, @shelf_level, @position, @ground_x, @ground_z, @size_w, @size_d, @size_h, @color, @condition, @parent_pallet_id)
  `);
  const insItem = db.prepare(`
    INSERT INTO items (id, company_id, name, description, color, room_id, floor_index, pallet_id, box_id, shelf_id, shelf_level, shelf_slot, ground_x, ground_z, layer, position, size_w, size_d, size_h, weight_kg, quantity)
    VALUES (@id, @company_id, @name, @description, @color, @room_id, @floor_index, @pallet_id, @box_id, @shelf_id, @shelf_level, @shelf_slot, @ground_x, @ground_z, @layer, @position, @size_w, @size_d, @size_h, @weight_kg, @quantity)
  `);
  const upsertMeta = db.prepare(`
    INSERT INTO warehouse_meta (company_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value
  `);

  const tx = db.transaction(() => {
    // Serialize saves for the same company before comparing snapshot revisions.
    db.lockWarehouse?.(companyId);
    const previousMeta = Object.fromEntries(db.prepare('SELECT key, value FROM warehouse_meta WHERE company_id = ?').all(companyId).map(r => [r.key, r.value]));
    const previousTiers = JSON.parse(previousMeta.removed_tier_history || '{}');
    const previousPending = JSON.parse(previousMeta.pending_item_placements || '{}');
    const previousHidden = new Set(JSON.parse(previousMeta.item_hidden_for_sales || '[]'));
    const revision = Number(previousMeta.state_revision || 0);
    if (body.revision !== undefined && body.revision !== revision) {
      throw Object.assign(new Error('Склад изменён на другом устройстве. Обновите данные перед сохранением.'), {code:'STALE_WAREHOUSE_SNAPSHOT'});
    }
    const previousLinks = JSON.parse(previousMeta.item_onec_ids || '{}');
    const previousLocations = JSON.parse(previousMeta.shelf_locations || '{}');
    const previousLabels = readWarehouseLabels(db, companyId, previousMeta.object_labels ?? null);
    const labels = reconcileWarehouseLabels(previousLabels, shelves, pallets);
    const previousShelves = new Map(db.prepare('SELECT * FROM shelves WHERE company_id = ?').all(companyId).map(r => [r.id,r]));
    const locations = Object.create(null);
    const itemIdSet = new Set(items.map(i => String(i.id)));
    const retiring = shelves.some(s => s.removedLevels?.length);
    const priorRows = table => retiring ? db.prepare(`SELECT * FROM ${table} WHERE company_id = ?`).all(companyId) : [];
    const previousPallets = priorRows('pallets');
    const previousBoxes = priorRows('boxes');
    const previousItems = priorRows('items');
    // Multi-tenant cleanup
    assertProductionWarehouseSnapshot(db,companyId,body,items);
    db.prepare('DELETE FROM warehouse_meta WHERE company_id = ? OR company_id IS NULL').run(companyId);
    db.prepare('DELETE FROM items WHERE company_id = ? OR company_id IS NULL').run(companyId);
    db.prepare('DELETE FROM boxes WHERE company_id = ? OR company_id IS NULL').run(companyId);
    db.prepare('DELETE FROM pallets WHERE company_id = ? OR company_id IS NULL').run(companyId);
    db.prepare('DELETE FROM shelves WHERE company_id = ? OR company_id IS NULL').run(companyId);

    for (const s of shelves) {
      const pos = Array.isArray(s.position) ? s.position : [0, 0, 0];
      const beamTiers = Math.max(1, Math.min(14, Math.floor(Number(s.beamTiers) || 1)));
      const id = String(s.id);
      const prior = previousShelves.get(String(s.id));
      const priorRemoved = readRemovedLevels(previousLocations[id]?.removedLevels, prior?.beam_tiers);
      const removedLevels = readRemovedLevels(s.removedLevels ?? priorRemoved, beamTiers);
      if (priorRemoved.length && beamTiers < prior.beam_tiers) {
        throw tierConflict('Нельзя перенумеровать ярусы стеллажа после удаления яруса.');
      }
      const isOnRemovedTier = row => String(row.shelfId) === String(s.id) && removedLevels.includes(Number(row.shelfLevel ?? 0));
      const retiredNow = new Set(removedLevels.filter(level => !priorRemoved.includes(level)));
      if (retiredNow.size) {
        const wasOnTier = row => row.shelf_id === id && retiredNow.has(Number(row.shelf_level ?? 0));
        const loadedPallets = previousPallets.filter(wasOnTier);
        const palletIds = new Set(loadedPallets.map(row => row.id));
        const loadedBoxes = previousBoxes.filter(row =>
          row.parent_pallet_id ? palletIds.has(row.parent_pallet_id) : wasOnTier(row));
        const boxIds = new Set(loadedBoxes.map(row => row.id));
        const wouldDeleteStock =
          loadedPallets.some(row => !palletIdSet.has(row.id)) ||
          loadedBoxes.some(row => !boxIdSet.has(row.id)) ||
          previousItems.some(row => !itemIdSet.has(row.id) && (
            palletIds.has(row.pallet_id) || boxIds.has(row.box_id) ||
            (!row.pallet_id && !row.box_id && wasOnTier(row))
          ));
        if (wouldDeleteStock) throw tierConflict('Перед удалением яруса переместите размещённый на нём груз.');
      }
      if (removedLevels.length && (pallets.some(isOnRemovedTier) ||
          boxes.some(row => !row.parentPalletId && isOnRemovedTier(row)) ||
          items.some(row => !row.boxId && !row.palletId && isOnRemovedTier(row)))) {
        throw tierConflict('Перед удалением яруса переместите размещённый на нём груз.');
      }
      const levelHeight = Math.min(3.5, Math.max(0.55, Number(s.levelHeight) || 1.8));
      const rackType = String(s.rackType || 'r1300');
      insShelf.run({
        id: String(s.id),
        company_id: companyId,
        name: String(s.name ?? ''),
        room_id: String(s.roomId || activeRoomId || 'room_main'),
        floor_index: Math.max(0, Math.floor(Number(s.floorIndex) || 0)),
        pos_x: Number(pos[0]) || 0,
        pos_y: Number(pos[1]) || 0,
        pos_z: Number(pos[2]) || 0,
        rotation: Number(s.rotation) || 0,
        beam_tiers: beamTiers,
        level_height: levelHeight,
        level_heights: JSON.stringify(normalizeShelfLevelHeightsForDb(s.levelHeights, beamTiers, levelHeight)),
        level_load_limits: JSON.stringify(normalizeShelfLevelLoadsForDb(s.levelLoadLimitsKg, beamTiers, rackType)),
        rack_type: rackType,
        width: Number(s.width) || 3.5,
        depth: Number(s.depth) || 1.2,
        slot_columns: normalizeShelfSlotAxisForDb(s.slotColumns),
        slot_rows: normalizeShelfSlotAxisForDb(s.slotRows),
        slot_columns_by_level: JSON.stringify(normalizeShelfSlotAxisListForDb(s.slotColumnsByLevel, beamTiers)),
        slot_rows_by_level: JSON.stringify(normalizeShelfSlotAxisListForDb(s.slotRowsByLevel, beamTiers)),
      });
      const next = { ...s, beamTiers, width: Number(s.width) || 3.5, depth: Number(s.depth) || 1.2,
        levelHeights: normalizeShelfLevelHeightsForDb(s.levelHeights, beamTiers, levelHeight),
        slotColumns: normalizeShelfSlotAxisForDb(s.slotColumns), slotRows: normalizeShelfSlotAxisForDb(s.slotRows),
        slotColumnsByLevel: normalizeShelfSlotAxisListForDb(s.slotColumnsByLevel, beamTiers),
        slotRowsByLevel: normalizeShelfSlotAxisListForDb(s.slotRowsByLevel, beamTiers) };
      const location = reconcileLocationLabel(prior && rowToShelf(prior), next, previousLocations[id],
        previousLabels.shelf[id], labels.shelf[id], s.locationEditId);
      locations[id] = { removedLevels, location_label_id: location.labelId, location_edit_id: location.editId };
    }

    for (const p of pallets) {
      const shelfId = resolveFk(p.shelfId, shelfIdSet);
      const shelf = shelfId ? shelfById.get(shelfId) : null;
      const ground = Array.isArray(p.groundPosition) ? p.groundPosition : null;
      insPallet.run({
        id: String(p.id),
        company_id: companyId,
        name: String(p.name ?? ''),
        room_id: String(p.roomId || shelf?.roomId || activeRoomId || 'room_main'),
        floor_index: Math.max(0, Math.floor(Number(p.floorIndex ?? (shelf ? shelf.floorIndex : activeFloorIndex)) || 0)),
        shelf_id: shelfId,
        shelf_level: Math.floor(Number(p.shelfLevel) || 0),
        position: Math.floor(Number(p.position) || 0),
        ground_x: ground && !shelfId ? Number(ground[0]) || 0 : null,
        ground_z: ground && !shelfId ? Number(ground[1]) || 0 : null,
        condition: p.condition === 'damaged' ? 'damaged' : 'normal',
        size_w: Math.max(0.3, Number(p.sizeW) || 0.775),
        size_d: Math.max(0.3, Number(p.sizeD) || 1.2),
        size_h: Math.max(0.08, Number(p.sizeH) || 0.145),
      });
    }

    for (const b of boxes) {
      const ground = Array.isArray(b.groundPosition) ? b.groundPosition : null;
      const shelfId = resolveFk(b.shelfId, shelfIdSet);
      const shelf = shelfId ? shelfById.get(shelfId) : null;
      const parentPalletId = resolveFk(b.parentPalletId, palletIdSet);
      insBox.run({
        id: String(b.id),
        company_id: companyId,
        name: String(b.name ?? ''),
        room_id: String(b.roomId || shelf?.roomId || activeRoomId || 'room_main'),
        floor_index: Math.max(0, Math.floor(Number(b.floorIndex ?? (shelf ? shelf.floorIndex : activeFloorIndex)) || 0)),
        shelf_id: shelfId,
        shelf_level: Math.floor(Number(b.shelfLevel) || 0),
        position: Math.floor(Number(b.position) || 0),
        ground_x: ground ? Number(ground[0]) || 0 : null,
        ground_z: ground ? Number(ground[1]) || 0 : null,
        size_w: Number(b.sizeW) || 0.5,
        size_d: Number(b.sizeD) || 0.5,
        size_h: Number(b.sizeH) || 0.4,
        color: String(b.color || '#d97706'),
        condition: b.condition === 'damaged' ? 'damaged' : 'normal',
        parent_pallet_id: parentPalletId,
      });
    }

    for (const it of items) {
      const ground = Array.isArray(it.groundPosition) ? it.groundPosition : null;
      const palletId = resolveFk(it.palletId, palletIdSet);
      const boxId = resolveFk(it.boxId, boxIdSet);
      const shelfId = resolveFk(it.shelfId, shelfIdSet);
      const box = boxId ? boxById.get(boxId) : null;
      const pallet = palletId ? palletById.get(palletId) : null;
      const shelf = shelfId ? shelfById.get(shelfId) : null;
      insItem.run({
        id: String(it.id),
        company_id: companyId,
        name: String(it.name ?? ''),
        description: String(it.description ?? ''),
        color: String(it.color ?? '#3b82f6'),
        room_id: String(it.roomId || box?.roomId || pallet?.roomId || shelf?.roomId || activeRoomId || 'room_main'),
        floor_index: Math.max(0, Math.floor(Number(it.floorIndex ?? box?.floorIndex ?? pallet?.floorIndex ?? shelf?.floorIndex ?? activeFloorIndex) || 0)),
        pallet_id: palletId,
        box_id: boxId,
        shelf_id: shelfId,
        shelf_level: Math.floor(Number(it.shelfLevel) || 0),
        shelf_slot: Math.floor(Number(it.shelfSlot) || 0),
        ground_x: ground ? Number(ground[0]) || 0 : null,
        ground_z: ground ? Number(ground[1]) || 0 : null,
        layer: Math.floor(Number(it.layer) || 0),
        position: Math.floor(Number(it.position) || 0),
        size_w: Number(it.sizeW) || 0.2,
        size_d: Number(it.sizeD) || 0.2,
        size_h: Number(it.sizeH) || 0.25,
        weight_kg: Math.max(0, Number(it.weightKg) || 0),
        quantity: it.quantity,
      });
    }

    const itemOneCIds = Object.fromEntries(items
      .map(item => [String(item.id), typeof item.oneCId === 'string'
        ? item.oneCId.trim() : previousLinks[String(item.id)] || ''])
      .filter(([, id]) => id));
    const saveField = (key, rows, field) => {
      const prior = JSON.parse(previousMeta[key] || '{}');
      const values = rows.map(row => [row.id, typeof row[field] === 'string'
        ? row[field].trim().slice(0, 120) : prior[row.id]]).filter(([, value]) => value);
      upsertMeta.run(companyId, key, JSON.stringify(Object.fromEntries(values)));
    };
    saveField('item_batch_numbers', items, 'batchNumber');
    saveField('object_onec_ids', [...shelves, ...pallets, ...boxes], 'oneCId');
    upsertMeta.run(companyId, 'object_labels', JSON.stringify(labels));
    upsertMeta.run(companyId, 'shelf_locations', JSON.stringify(locations));
    upsertMeta.run(companyId, 'item_onec_ids', JSON.stringify(itemOneCIds));
    const histories = Object.fromEntries(shelves.map(s => {
      const history = s.removedTierHistory ?? previousTiers[s.id];
      return [s.id, Array.isArray(history) ? history.filter(t => t && Number.isInteger(t.level) &&
        t.level >= 0 && t.level < 14 && Number.isFinite(t.height) && Number.isFinite(t.limit)).slice(-14) : []];
    }));
    upsertMeta.run(companyId, 'removed_tier_history', JSON.stringify(histories));
    const hiddenIds = items.filter(item => item.hiddenForSales === true ||
      (typeof item.hiddenForSales !== 'boolean' && previousHidden.has(String(item.id)))).map(item => String(item.id));
    upsertMeta.run(companyId, 'item_hidden_for_sales', JSON.stringify(hiddenIds));
    const pending = Object.fromEntries(items.filter(item => !item.boxId && !item.palletId && !item.shelfId && !item.groundPosition)
      .map(item => [String(item.id), item.pendingPlacement === undefined ? previousPending[item.id] : item.pendingPlacement])
      .filter(([, point]) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)));
    upsertMeta.run(companyId, 'pending_item_placements', JSON.stringify(pending));
    upsertMeta.run(companyId, 'next_obj_id', String(nextId));
    upsertMeta.run(companyId, 'layer_add_targets', JSON.stringify(layerAddTargetByPallet));
    upsertMeta.run(companyId, 'pending_item_dims', JSON.stringify(pendingItemDims));
    upsertMeta.run(companyId, 'floor_zones', JSON.stringify(floorZones));
    upsertMeta.run(companyId, 'floor_plan', JSON.stringify(floorPlan));
    upsertMeta.run(companyId, 'rooms', JSON.stringify(rooms));
    upsertMeta.run(companyId, 'active_room_id', activeRoomId);
    upsertMeta.run(companyId, 'active_floor_index', String(activeFloorIndex));
    upsertMeta.run(companyId, 'scene_objects', JSON.stringify(sceneObjects));
    upsertMeta.run(companyId, 'warehouse_2d_plans', JSON.stringify(warehouse2DPlans));
    upsertMeta.run(companyId, 'state_revision', String(revision + 1));
    upsertMeta.run(companyId, 'client_saved_at', String(clientSavedAt));
  });

  tx();
}

function escapeLike(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function searchItems(db, queryRaw, companyId) {
  if (!companyId) return [];
  const q = String(queryRaw || '').trim();
  if (q.length < 1) return [];

  const needle = `%${escapeLike(q)}%`;

  const itemRows = db
    .prepare(
      `
    SELECT
      'item' AS object_type,
      i.id AS item_id,
      i.name AS item_name,
      i.description AS item_description,
      i.layer AS item_layer,
      i.position AS item_position,
      p.id AS pallet_id,
      p.name AS pallet_name,
      b.id AS box_id,
      b.name AS box_name,
      COALESCE(p.shelf_level, b.shelf_level, i.shelf_level, 0) AS shelf_level,
      COALESCE(p.position, b.position, i.shelf_slot, 0) AS pallet_slot,
      s.id AS shelf_id,
      s.name AS shelf_name,
      COALESCE(i.ground_x, b.ground_x) AS ground_x,
      COALESCE(i.ground_z, b.ground_z) AS ground_z
    FROM items i
    LEFT JOIN pallets p ON p.company_id = i.company_id AND p.id = i.pallet_id
    LEFT JOIN boxes b ON b.company_id = i.company_id AND b.id = i.box_id
    LEFT JOIN shelves s ON s.company_id = i.company_id AND s.id = COALESCE(p.shelf_id, b.shelf_id, i.shelf_id)
    WHERE i.company_id = ?
      AND (i.name LIKE ? ESCAPE '\\'
           OR i.description LIKE ? ESCAPE '\\'
           OR i.id LIKE ? ESCAPE '\\')
    LIMIT 80
  `,
    )
    .all(companyId, needle, needle, needle);

  const boxRows = db
    .prepare(
      `
    SELECT
      'box' AS object_type,
      b.id AS item_id,
      b.name AS item_name,
      '' AS item_description,
      0 AS item_layer,
      b.position AS item_position,
      NULL AS pallet_id,
      NULL AS pallet_name,
      b.id AS box_id,
      b.name AS box_name,
      b.shelf_level AS shelf_level,
      b.position AS pallet_slot,
      s.id AS shelf_id,
      s.name AS shelf_name,
      b.ground_x AS ground_x,
      b.ground_z AS ground_z
    FROM boxes b
    LEFT JOIN shelves s ON s.company_id = b.company_id AND s.id = b.shelf_id
    WHERE b.company_id = ?
      AND (b.name LIKE ? ESCAPE '\\'
           OR b.id LIKE ? ESCAPE '\\')
    LIMIT 80
  `,
    )
    .all(companyId, needle, needle);

  return [...itemRows, ...boxRows]
    .slice(0, 80)
    .map((r) => ({
      objectType: r.object_type,
      objectId: r.item_id,
      objectName: r.item_name,
      itemId: r.item_id,
      itemName: r.item_name,
      itemDescription: r.item_description,
      layer: r.item_layer,
      positionInLayer: r.item_position,
      palletId: r.pallet_id,
      palletName: r.pallet_name,
      boxId: r.box_id,
      boxName: r.box_name,
      shelfLevel: r.shelf_level ?? 0,
      palletSlot: r.pallet_slot ?? 0,
      shelfId: r.shelf_id,
      shelfName: r.shelf_name || 'Зона хранения',
      groundPosition:
        r.ground_x !== null && r.ground_x !== undefined && r.ground_z !== null && r.ground_z !== undefined
          ? [r.ground_x, r.ground_z]
          : null,
      quantity: r.quantity,
      createdAt: r.created_at,
    }));
}

export function getPublicItemInfo(db, itemId) {
  const row = db.prepare(`
    SELECT i.*, COALESCE(s.company_id, b.company_id, i.company_id) AS company_id
    FROM items i
    LEFT JOIN pallets p ON p.company_id = i.company_id AND p.id = i.pallet_id
    LEFT JOIN boxes b ON b.company_id = i.company_id AND b.id = i.box_id
    LEFT JOIN shelves s ON s.company_id = i.company_id AND s.id = COALESCE(p.shelf_id, b.shelf_id, i.shelf_id)
    WHERE i.id = ?
  `).get(itemId);
  if (!row) return null;
  return rowToItem(row);
}

function normalizeItemLookupCode(code) {
  let value = String(code || '').trim();
  if (!value) return '';

  for (let i = 0; i < 3; i += 1) {
    try {
      const decoded = decodeURIComponent(value).trim();
      if (!decoded || decoded === value) break;
      value = decoded;
    } catch {
      break;
    }
  }

  const extractFromUrl = (raw) => {
    try {
      const url = new URL(raw, 'https://open-factory.ru');
      const queryCode = url.searchParams.get('code') || url.searchParams.get('id');
      if (queryCode) return queryCode.trim();
      const parts = url.pathname.split('/').filter(Boolean);
      const publicItemIndex = parts.findIndex((part, index) => part === 'public' && parts[index + 1] === 'item');
      if (publicItemIndex >= 0 && parts[publicItemIndex + 2]) return parts.slice(publicItemIndex + 2).join('/').trim();
      if (parts[0] === 'item' && parts[1]) return parts.slice(1).join('/').trim();
    } catch {
      return '';
    }
    return '';
  };

  const extracted = /^https?:\/\//i.test(value) || value.startsWith('/public/item/') || value.startsWith('public/item/')
    ? extractFromUrl(value)
    : '';
  if (extracted) return normalizeItemLookupCode(extracted);

  return value.trim();
}

function getPalletSlotXForMobile(shelfWidth, position) {
  const width = Math.max(0.1, Number(shelfWidth) || 3.5);
  const slotWidth = 0.875;
  const slotCount = Math.max(1, Math.floor(width / slotWidth));
  const index = Math.min(Math.max(0, Number(position) || 0), slotCount - 1);
  return -width / 2 + slotWidth / 2 + index * slotWidth;
}

function rowToMobileItem(row) {
  if (!row) return null;
  const item = rowToItem(row);
  const locationParts = [];
  if (row.box_name) locationParts.push(`Коробка: ${row.box_name}`);
  if (row.pallet_name) locationParts.push(`Палета: ${row.pallet_name}`);
  if (row.shelf_name) {
    locationParts.push(`${row.shelf_name}, ярус ${Number(row.shelf_level ?? row.item_shelf_level ?? 0) + 1}`);
  }
  if (!locationParts.length && item.groundPosition) {
    locationParts.push(`Пол: X ${item.groundPosition[0].toFixed(2)}, Z ${item.groundPosition[1].toFixed(2)}`);
  }
  const routedGroundPosition = item.groundPosition
    ?? (row.box_ground_x !== null && row.box_ground_x !== undefined && row.box_ground_z !== null && row.box_ground_z !== undefined
      ? [Number(row.box_ground_x), Number(row.box_ground_z)]
      : null)
    ?? (row.box_parent_pallet_shelf_x !== null && row.box_parent_pallet_shelf_x !== undefined && row.box_parent_pallet_shelf_z !== null && row.box_parent_pallet_shelf_z !== undefined
      ? [
          Number(row.box_parent_pallet_shelf_x) + getPalletSlotXForMobile(row.box_parent_pallet_shelf_width, row.box_parent_pallet_position),
          Number(row.box_parent_pallet_shelf_z),
        ]
      : null)
    ?? (row.shelf_pos_x !== null && row.shelf_pos_x !== undefined && row.shelf_pos_z !== null && row.shelf_pos_z !== undefined
      ? [
          Number(row.shelf_pos_x) + (row.pallet_slot !== null && row.pallet_slot !== undefined ? getPalletSlotXForMobile(row.shelf_width, row.pallet_slot) : 0),
          Number(row.shelf_pos_z),
        ]
      : null);
  return {
    ...item,
    groundPosition: routedGroundPosition,
    location: locationParts.length ? locationParts.join(', ') : 'Не размещён',
  };
}

function rowToMobileBox(row) {
  if (!row) return null;
  const box = rowToBox(row);
  const locationParts = [];
  if (row.parent_pallet_name) locationParts.push(`Палета: ${row.parent_pallet_name}`);
  if (row.shelf_name) locationParts.push(`${row.shelf_name}, ярус ${Number(row.shelf_level ?? 0) + 1}`);
  if (!locationParts.length && box.groundPosition) {
    locationParts.push(`Пол: X ${box.groundPosition[0].toFixed(2)}, Z ${box.groundPosition[1].toFixed(2)}`);
  }
  const routedGroundPosition = box.groundPosition
    ?? (row.parent_pallet_shelf_x !== null && row.parent_pallet_shelf_x !== undefined && row.parent_pallet_shelf_z !== null && row.parent_pallet_shelf_z !== undefined
      ? [
          Number(row.parent_pallet_shelf_x) + getPalletSlotXForMobile(row.parent_pallet_shelf_width, row.parent_pallet_position),
          Number(row.parent_pallet_shelf_z),
        ]
      : null)
    ?? (row.shelf_pos_x !== null && row.shelf_pos_x !== undefined && row.shelf_pos_z !== null && row.shelf_pos_z !== undefined
      ? [Number(row.shelf_pos_x), Number(row.shelf_pos_z)]
      : null);
  return {
    id: box.id,
    name: box.name,
    description: box.condition === 'damaged' ? 'Коробка повреждена' : '',
    color: box.color,
    quantity: Number(row.items_count || 0),
    sizeW: box.sizeW,
    sizeD: box.sizeD,
    sizeH: box.sizeH,
    weightKg: 0,
    groundPosition: routedGroundPosition,
    createdAt: row.created_at || '',
    location: locationParts.length ? locationParts.join(', ') : 'Не размещена',
    condition: box.condition,
  };
}

function getBoxContents(db, companyId, boxId) {
  return db.prepare(`
    SELECT id, name, description, quantity, size_w, size_d, size_h, weight_kg
    FROM items
    WHERE company_id = ? AND box_id = ?
    ORDER BY name ASC, id ASC
  `).all(companyId, boxId).map((r) => ({
    objectType: 'item',
    id: r.id,
    name: r.name,
    description: r.description || '',
    quantity: r.quantity ?? 1,
    sizeW: r.size_w,
    sizeD: r.size_d,
    sizeH: r.size_h,
    weightKg: r.weight_kg ?? 0,
  }));
}

function getPalletContents(db, companyId, palletId) {
  const items = db.prepare(`
    SELECT id, name, description, quantity, size_w, size_d, size_h, weight_kg
    FROM items
    WHERE company_id = ? AND pallet_id = ?
    ORDER BY layer ASC, position ASC
  `).all(companyId, palletId).map((r) => ({
    objectType: 'item',
    id: r.id,
    name: r.name,
    description: r.description || '',
    quantity: r.quantity ?? 1,
    sizeW: r.size_w,
    sizeD: r.size_d,
    sizeH: r.size_h,
    weightKg: r.weight_kg ?? 0,
  }));
  const boxes = db.prepare(`
    SELECT id, name, size_w, size_d, size_h, condition
    FROM boxes
    WHERE company_id = ? AND parent_pallet_id = ?
    ORDER BY name ASC, id ASC
  `).all(companyId, palletId).map((r) => ({
    objectType: 'box',
    id: r.id,
    name: r.name,
    description: r.condition === 'damaged' ? 'Коробка повреждена' : '',
    quantity: db.prepare('SELECT COUNT(*) AS c FROM items WHERE company_id = ? AND box_id = ?').get(companyId, r.id)?.c ?? 0,
    sizeW: r.size_w,
    sizeD: r.size_d,
    sizeH: r.size_h,
    weightKg: 0,
  }));
  return [...boxes, ...items];
}

function getCompanyFloorZones(db, companyId) {
  const raw = db
    .prepare("SELECT value FROM warehouse_meta WHERE company_id = ? AND key = 'floor_zones'")
    .get(companyId)?.value;
  if (!raw) return [];
  try {
    const zones = JSON.parse(raw);
    if (!Array.isArray(zones)) return [];
    return zones
      .filter((zone) => zone && typeof zone === 'object')
      .map((zone) => ({
        id: String(zone.id || ''),
        name: String(zone.name || ''),
        kind: String(zone.kind || 'storage'),
        minX: Number(zone.minX) || 0,
        maxX: Number(zone.maxX) || 0,
        minZ: Number(zone.minZ) || 0,
        maxZ: Number(zone.maxZ) || 0,
      }))
      .filter((zone) => zone.id && zone.maxX > zone.minX && zone.maxZ > zone.minZ);
  } catch {
    return [];
  }
}

function getMobileMapSnapshot(db, companyId) {
  const state = getWarehouseState(db, companyId) || {};
  return {
    shelves: Array.isArray(state.shelves) ? state.shelves : [],
    pallets: Array.isArray(state.pallets) ? state.pallets : [],
    boxes: Array.isArray(state.boxes) ? state.boxes : [],
    items: Array.isArray(state.items) ? state.items : [],
    floorZones: Array.isArray(state.floorZones) ? state.floorZones : getCompanyFloorZones(db, companyId),
    floorPlan: state.floorPlan || null,
  };
}

function withMobileMap(db, companyId, payload) {
  if (!payload) return payload;
  const map = getMobileMapSnapshot(db, companyId);
  return {
    ...payload,
    floorZones: payload.floorZones || map.floorZones,
    map,
  };
}

function getMobileWarehouseLocation(db, companyId, location) {
  if (location?.companyId !== Number(companyId)) return null;
  const state = getWarehouseState(db, companyId);
  const shelf = state.shelves.find(s => location.shelfId ? s.id === location.shelfId : s.locationLabelId === location.labelId);
  const { level, slot } = location;
  if (!isWarehouseLocationValid(shelf, level, slot)) return null;
  const atLocation = (row, index) => row.shelfId === shelf.id && (row.shelfLevel ?? 0) === level && (slot === null || (index ?? 0) === slot);
  const contents = [
    ...state.pallets.filter(p => atLocation(p,p.position)).map(({id,name}) => ({objectType:'pallet',id,name})),
    ...state.boxes.filter(b => !b.parentPalletId && atLocation(b,b.position)).map(({id,name}) => ({objectType:'box',id,name})),
    ...state.items.filter(i => !i.palletId && !i.boxId && atLocation(i,i.shelfSlot)).map(({id,name,quantity}) => ({objectType:'item',id,name,quantity})),
  ];
  const locationName = `Ярус ${level + 1}${slot === null ? '' : ` · ячейка ${slot + 1}`}`;
  const [columns, rows] = getLocationGrid(shelf, level);
  const dx = slot === null ? 0 : shelf.width * ((slot % columns + 0.5) / columns - 0.5);
  const dz = slot === null ? 0 : shelf.depth * ((Math.floor(slot / columns) + 0.5) / rows - 0.5);
  const angle = shelf.rotation || 0;
  return {
    objectType: 'shelf',
    item: {
      id: shelf.id, name: `${shelf.name} · ${locationName.toLowerCase()}`, description: '', quantity: contents.length,
      sizeW: slot === null ? shelf.width : shelf.width / columns,
      sizeD: slot === null ? shelf.depth : shelf.depth / rows,
      sizeH: shelf.levelHeights[level], weightKg: 0, createdAt: '',
      groundPosition: [shelf.position[0] + dx * Math.cos(angle) + dz * Math.sin(angle), shelf.position[2] - dx * Math.sin(angle) + dz * Math.cos(angle)],
      location: locationName, contents,
    },
    floorZones: state.floorZones,
    map: { shelves: state.shelves, pallets: state.pallets, boxes: state.boxes, items: state.items, floorZones: state.floorZones, floorPlan: state.floorPlan },
  };
}

export function getMobileItemInfo(db, companyId, code) {
  const normalized = normalizeItemLookupCode(code);
  if (!companyId || !normalized) return null;
  if (normalized.startsWith('warehouse-location:')) return getMobileWarehouseLocation(db, companyId, parseWarehouseLocation(normalized));
  const legacy = /^shelf-level:(.+):(\d+)$/.exec(normalized) || /^shelf-slot:(.+):(\d+):(\d+)$/.exec(normalized);
  if (legacy) return getMobileWarehouseLocation(db, companyId, {
    companyId: Number(companyId), shelfId: legacy[1], level: Number(legacy[2]), slot: legacy[3] == null ? null : Number(legacy[3]),
  });
  const object = /^warehouse-object:([1-9]\d*):(item|box|zone):(.+)$/.exec(normalized);
  if (normalized.startsWith('warehouse-object:') && (!object || Number(object[1]) !== Number(companyId))) return null;
  const type = object?.[2];
  const label = parseWarehouseLabel(normalized);
  const exact = Boolean(object || label);
  const lookup = normalized.startsWith('warehouse-label:') ? resolveWarehouseLabel(db, companyId, label) : object?.[3] ?? normalized;
  if (!lookup) return null;
  const row = label || (type && type !== 'item') ? null : db.prepare(`
    SELECT
      i.*,
      p.name AS pallet_name,
      p.shelf_id AS pallet_shelf_id,
      p.shelf_level AS item_shelf_level,
      i.shelf_level AS direct_shelf_level,
      i.shelf_slot AS direct_shelf_slot,
      b.name AS box_name,
      b.shelf_id AS box_shelf_id,
      b.shelf_level AS box_shelf_level,
      s.name AS shelf_name,
      s.pos_x AS shelf_pos_x,
      s.pos_z AS shelf_pos_z,
      s.width AS shelf_width,
      b.ground_x AS box_ground_x,
      b.ground_z AS box_ground_z,
      bp.position AS box_parent_pallet_position,
      bs.pos_x AS box_parent_pallet_shelf_x,
      bs.pos_z AS box_parent_pallet_shelf_z,
      bs.width AS box_parent_pallet_shelf_width,
      COALESCE(p.position, b.position, i.shelf_slot, 0) AS pallet_slot,
      COALESCE(p.shelf_level, b.shelf_level, i.shelf_level, 0) AS shelf_level
    FROM items i
    LEFT JOIN pallets p ON p.company_id = i.company_id AND p.id = i.pallet_id
    LEFT JOIN boxes b ON b.company_id = i.company_id AND b.id = i.box_id
    LEFT JOIN pallets bp ON bp.company_id = b.company_id AND bp.id = b.parent_pallet_id
    LEFT JOIN shelves bs ON bs.company_id = bp.company_id AND bs.id = bp.shelf_id
    LEFT JOIN shelves s ON s.company_id = i.company_id AND s.id = COALESCE(p.shelf_id, b.shelf_id, i.shelf_id)
    WHERE i.company_id = ? AND (i.id = ? OR (? = 0 AND i.name = ?))
    ORDER BY CASE WHEN i.name = ? THEN 0 ELSE 1 END, i.created_at DESC
    LIMIT 1
  `).get(companyId, lookup, Number(exact), lookup, lookup);
  const item = rowToMobileItem(row);
  if (item) {
    const batches = db.prepare("SELECT value FROM warehouse_meta WHERE company_id = ? AND key = 'item_batch_numbers'").get(companyId);
    item.batchNumber = JSON.parse(batches?.value || '{}')[item.id] || '';
  }
  if (!item) {
    if (type === 'item') return null;
    const boxRow = label || type === 'zone' ? null : db.prepare(`
      SELECT
        b.*,
        s.name AS shelf_name,
        s.pos_x AS shelf_pos_x,
        s.pos_z AS shelf_pos_z,
        s.width AS shelf_width,
        p.name AS parent_pallet_name,
        p.position AS parent_pallet_position,
        ps.pos_x AS parent_pallet_shelf_x,
        ps.pos_z AS parent_pallet_shelf_z,
        ps.width AS parent_pallet_shelf_width,
        (SELECT COUNT(*) FROM items i WHERE i.company_id = b.company_id AND i.box_id = b.id) AS items_count
      FROM boxes b
      LEFT JOIN shelves s ON s.company_id = b.company_id AND s.id = b.shelf_id
      LEFT JOIN pallets p ON p.company_id = b.company_id AND p.id = b.parent_pallet_id
      LEFT JOIN shelves ps ON ps.company_id = p.company_id AND ps.id = p.shelf_id
      WHERE b.company_id = ? AND (b.id = ? OR (? = 0 AND b.name = ?))
      ORDER BY CASE WHEN b.name = ? THEN 0 ELSE 1 END, b.id DESC
      LIMIT 1
    `).get(companyId, lookup, Number(exact), lookup, lookup);
    const box = rowToMobileBox(boxRow);
    if (box) {
      return withMobileMap(db, companyId, {
        objectType: 'box',
        item: { ...box, contents: getBoxContents(db, companyId, box.id) },
        floorZones: getCompanyFloorZones(db, companyId),
      });
    }
    if (type === 'box') return null;
    const palletRow = type || label?.type === 'shelf' ? null : db.prepare(`
      SELECT p.*, s.name AS shelf_name, s.pos_x AS shelf_pos_x, s.pos_z AS shelf_pos_z, s.width AS shelf_width
      FROM pallets p
      LEFT JOIN shelves s ON s.company_id = p.company_id AND s.id = p.shelf_id
      WHERE p.company_id = ? AND (p.id = ? OR p.name = ?)
      ORDER BY CASE WHEN p.name = ? THEN 0 ELSE 1 END, p.id DESC
      LIMIT 1
    `).get(companyId, lookup, exact ? null : lookup, exact ? null : lookup);
    if (palletRow) {
      return withMobileMap(db, companyId, {
        objectType: 'pallet',
        item: {
          id: palletRow.id,
          name: palletRow.name,
          description: '',
          quantity: getPalletContents(db, companyId, palletRow.id).length,
          sizeW: palletRow.size_w,
          sizeD: palletRow.size_d,
          sizeH: palletRow.size_h,
          weightKg: 0,
          groundPosition: [
            Number(palletRow.shelf_pos_x || 0) + getPalletSlotXForMobile(palletRow.shelf_width, palletRow.position),
            Number(palletRow.shelf_pos_z || 0),
          ],
          createdAt: '',
          location: `${palletRow.shelf_name || 'Стеллаж'}, ярус ${Number(palletRow.shelf_level || 0) + 1}, слот ${Number(palletRow.position || 0) + 1}`,
          contents: getPalletContents(db, companyId, palletRow.id),
        },
        floorZones: getCompanyFloorZones(db, companyId),
      });
    }
    if (label?.type === 'pallet') return null;
    const shelfRow = type ? null : db.prepare(`
      SELECT * FROM shelves
      WHERE company_id = ? AND (id = ? OR name = ?)
      ORDER BY CASE WHEN name = ? THEN 0 ELSE 1 END, id DESC
      LIMIT 1
    `).get(companyId, lookup, exact ? null : lookup, exact ? null : lookup);
    if (shelfRow) {
      const contents = [
        ...db.prepare('SELECT id, name FROM pallets WHERE company_id = ? AND shelf_id = ? ORDER BY shelf_level, position').all(companyId, shelfRow.id).map((r) => ({ objectType: 'pallet', id: r.id, name: r.name })),
        ...db.prepare('SELECT id, name FROM boxes WHERE company_id = ? AND shelf_id = ? ORDER BY shelf_level, position').all(companyId, shelfRow.id).map((r) => ({ objectType: 'box', id: r.id, name: r.name })),
        ...db.prepare(`
          SELECT id, name, quantity
          FROM items
          WHERE company_id = ? AND shelf_id = ? AND pallet_id IS NULL AND box_id IS NULL
          ORDER BY shelf_level, shelf_slot, layer, position, name
        `).all(companyId, shelfRow.id).map((r) => ({ objectType: 'item', id: r.id, name: r.name, quantity: r.quantity ?? 1 })),
      ];
      return withMobileMap(db, companyId, {
        objectType: 'shelf',
        item: {
          id: shelfRow.id,
          name: shelfRow.name,
          description: '',
          quantity: contents.length,
          sizeW: shelfRow.width,
          sizeD: shelfRow.depth,
          sizeH: getShelfTotalHeightFromRow(shelfRow),
          weightKg: 0,
          groundPosition: [shelfRow.pos_x, shelfRow.pos_z],
          createdAt: '',
          location: `Пол: X ${Number(shelfRow.pos_x).toFixed(2)}, Z ${Number(shelfRow.pos_z).toFixed(2)}`,
          contents,
        },
        floorZones: getCompanyFloorZones(db, companyId),
      });
    }
    const zones = getCompanyFloorZones(db, companyId);
    const zone = zones.find((z) => z.id === lookup || (!exact && z.name === lookup));
    if (zone) {
      const contents = [
        ...db.prepare('SELECT id, name FROM items WHERE company_id = ? AND ground_x BETWEEN ? AND ? AND ground_z BETWEEN ? AND ? ORDER BY name')
          .all(companyId, zone.minX, zone.maxX, zone.minZ, zone.maxZ)
          .map((r) => ({ objectType: 'item', id: r.id, name: r.name })),
        ...db.prepare('SELECT id, name FROM boxes WHERE company_id = ? AND ground_x BETWEEN ? AND ? AND ground_z BETWEEN ? AND ? ORDER BY name')
          .all(companyId, zone.minX, zone.maxX, zone.minZ, zone.maxZ)
          .map((r) => ({ objectType: 'box', id: r.id, name: r.name })),
      ];
      return withMobileMap(db, companyId, {
        objectType: 'zone',
        item: {
          id: zone.id,
          name: zone.name || zone.id,
          description: zone.kind,
          quantity: contents.length,
          sizeW: zone.maxX - zone.minX,
          sizeD: zone.maxZ - zone.minZ,
          sizeH: 0,
          weightKg: 0,
          groundPosition: [(zone.minX + zone.maxX) / 2, (zone.minZ + zone.maxZ) / 2],
          createdAt: '',
          location: `Пол: X ${((zone.minX + zone.maxX) / 2).toFixed(2)}, Z ${((zone.minZ + zone.maxZ) / 2).toFixed(2)}`,
          contents,
        },
        floorZones: zones,
      });
    }
    return null;
  }
  return withMobileMap(db, companyId, {
    objectType: 'item',
    item,
    floorZones: getCompanyFloorZones(db, companyId),
  });
}

export function applyMobileItemAction(db, companyId, code, actionType, actor, payload = {}) {
  const lookup = normalizeItemLookupCode(code);
  const found = getMobileItemInfo(db, companyId, lookup);
  if (!found?.item) return null;
  const item = found.item;
  const objectType = found.objectType || 'item';
  if (!['item','box'].includes(objectType)) return null;
  const nowActor = String(actor || 'mobile').trim() || 'mobile';

  const tx = db.transaction(() => {
    db.lockWarehouse?.(companyId);
    db.prepare("INSERT INTO warehouse_meta (company_id,key,value) VALUES (?, 'state_revision', '1') ON CONFLICT(company_id,key) DO UPDATE SET value=CAST(CAST(warehouse_meta.value AS INTEGER)+1 AS TEXT)").run(companyId);
    db.prepare(`
      INSERT INTO item_actions (item_id, action_type, user_name, delta)
      VALUES (?, ?, ?, ?)
    `).run(item.id, actionType, nowActor, actionType === 'add_one' ? 1 : actionType === 'remove_one' ? -1 : 0);

    if (objectType === 'box') {
      if (actionType === 'add_one') return;
      if (actionType === 'remove_one') {
        db.prepare('DELETE FROM boxes WHERE company_id = ? AND id = ?').run(companyId, item.id);
        return;
      }
      if (actionType === 'move') {
        const x = Number(payload.groundX);
        const z = Number(payload.groundZ);
        if (!Number.isFinite(x) || !Number.isFinite(z)) {
          throw new Error('Нужно указать координаты новой позиции');
        }
        db.prepare(`
          UPDATE boxes
          SET shelf_id = NULL, parent_pallet_id = NULL, ground_x = ?, ground_z = ?, shelf_level = 0, position = 0
          WHERE company_id = ? AND id = ?
        `).run(x, z, companyId, item.id);
        return;
      }
    }

    if (actionType === 'add_one') {
      db.prepare('UPDATE items SET quantity = quantity + 1 WHERE company_id = ? AND id = ?').run(companyId, item.id);
      return;
    }

    if (actionType === 'remove_one') {
      const keep=assertProductionStockChange(db,companyId,item.id,Math.max(0,item.quantity-1));
      db.prepare('UPDATE items SET quantity = MAX(0, quantity - 1) WHERE company_id = ? AND id = ?').run(companyId, item.id);
      if(!keep)db.prepare('DELETE FROM items WHERE company_id = ? AND id = ? AND quantity <= 0').run(companyId, item.id);
      return;
    }

    if (actionType === 'move') {
      const x = Number(payload.groundX);
      const z = Number(payload.groundZ);
      if (!Number.isFinite(x) || !Number.isFinite(z)) {
        throw new Error('Нужно указать координаты новой позиции');
      }
      db.prepare(`
        UPDATE items
        SET pallet_id = NULL, box_id = NULL, shelf_id = NULL, shelf_level = 0, shelf_slot = 0, ground_x = ?, ground_z = ?, layer = 0, position = 0
        WHERE company_id = ? AND id = ?
      `).run(x, z, companyId, item.id);
      return;
    }

    throw new Error('Неизвестное действие');
  });

  tx();
  return getMobileItemInfo(db, companyId, lookup.startsWith('warehouse-object:') ? lookup : item.id) || withMobileMap(db, companyId, { item: null, floorZones: getCompanyFloorZones(db, companyId) });
}

export function logPublicAction(db,itemId,actionType,userName,delta=0){
  return db.transaction(()=>logPublicActionRecord(db,itemId,actionType,userName,delta)).immediate();
}

function logPublicActionRecord(db, itemId, actionType, userName, delta) {
  const item=db.prepare('SELECT company_id,quantity FROM items WHERE id=?').get(itemId);
  let keep=false;
  if(item&&(actionType==='remove'||actionType==='update_qty')){
    const next=actionType==='remove'?0:warehouseQuantity(item.quantity+Number(delta));
    keep=assertProductionStockChange(db,item.company_id,itemId,next,{deleting:actionType==='remove'});
  }
  db.prepare(`
    INSERT INTO item_actions (item_id, action_type, user_name, delta)
    VALUES (?, ?, ?, ?)
  `).run(itemId, actionType, userName, delta);

  if (actionType === 'remove') {
    db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  } else if (actionType === 'update_qty') {
    db.prepare('UPDATE items SET quantity = quantity + ? WHERE id = ?').run(delta, itemId);
    // Cleanup if qty reaches 0
    if(!keep)db.prepare('DELETE FROM items WHERE id = ? AND quantity <= 0').run(itemId);
  }
}

/**
 * Логировать действие сотрудника (палеты, коробки, товары).
 * Сохраняет в отдельную таблицу employee_actions.
 */
export function logEmployeeAction(db, { companyId, userId, userLogin, actionType, targetType, targetId, targetName, details }) {
  db.prepare(`
    INSERT INTO employee_actions (company_id, user_id, user_login, action_type, target_type, target_id, target_name, details)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(companyId, userId, userLogin, actionType, targetType, targetId || '', targetName || '', details || '');
}

/**
 * Получить историю действий сотрудников для компании.
 * Фильтр по сотруднику через userId опционально.
 */
export function getEmployeeActions(db, companyId, { limit = 100, userId } = {}) {
  let query = 'SELECT * FROM employee_actions WHERE company_id = ?';
  const params = [companyId];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  query += ' ORDER BY created_at DESC LIMIT ?';
  params.push(limit);

  return db.prepare(query).all(...params);
}
