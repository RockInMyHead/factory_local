import Database from 'better-sqlite3';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { initProductSchema } from './productLifecycle.js';

/** Product state lives in its own file. Never migrate the warehouse or audit DB. */
export function attachProductDatabase(main, filename, { postgres = false } = {}) {
  if (!postgres) {
    mkdirSync(dirname(filename), { recursive: true });
    const storage = new Database(filename);
    try { initProductSchema(storage); } finally { storage.close(); }
    main.prepare('ATTACH DATABASE ? AS product_state').run(filename);
  }
  const qualify = sql => sql.replace(/\b(product_accounts|product_events|product_consents|product_email_tokens|product_email_deliveries)\b/g, 'product_state.$1');
  return {
    prepare: sql => main.prepare(qualify(postgres ? sql :
      sql.replace(/(FROM|INTO) account_print_templates/g, '$1 product_state.account_print_templates'))),
    transaction: fn => main.transaction(fn),
  };
}
