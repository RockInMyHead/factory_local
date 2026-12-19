-- Previously issued QR codes have unknown measurements and remain valid.
ALTER TABLE virtual_labels
  ADD COLUMN units_per_box integer CHECK (units_per_box IS NULL OR (units_per_box > 0 AND kind = 'box')),
  ADD COLUMN weight_kg numeric(12,6) CHECK (weight_kg > 0),
  ADD COLUMN width_mm numeric(9,3) CHECK (width_mm > 0),
  ADD COLUMN depth_mm numeric(9,3) CHECK (depth_mm > 0),
  ADD COLUMN height_mm numeric(9,3) CHECK (height_mm > 0),
  ADD CONSTRAINT virtual_label_dimensions CHECK (num_nonnulls(width_mm, depth_mm, height_mm) IN (0, 3));
