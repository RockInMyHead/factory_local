-- Historical positions were measured on the X/Z plane with unknown height.
ALTER TABLE employee_tracking_points ADD COLUMN IF NOT EXISTS y DOUBLE PRECISION;
