-- Device telemetry sent with each GPS fix, shown on the Live Map.
ALTER TABLE employee_positions
  ADD COLUMN battery_pct SMALLINT,
  ADD COLUMN network VARCHAR(10),
  ADD COLUMN gps_on BOOLEAN;
