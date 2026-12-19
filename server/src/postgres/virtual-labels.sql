CREATE TABLE virtual_labels (
  company_id bigint NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  batch uuid NOT NULL,
  seq integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('item','box')),
  label_id text NOT NULL,
  name text NOT NULL,
  code text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  applied_at timestamptz,
  applied_by text,
  UNIQUE(company_id, batch, seq)
);
CREATE UNIQUE INDEX virtual_label_ids ON virtual_labels(company_id, lower(label_id));
