-- Per-employee GPS capture interval (seconds); the mobile app records a position this often.
ALTER TABLE employees ADD COLUMN gps_interval_seconds INTEGER NOT NULL DEFAULT 60;
