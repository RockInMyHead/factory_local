CREATE TABLE IF NOT EXISTS account_print_templates (
      user_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
      revision INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (user_id, company_id)
    );
