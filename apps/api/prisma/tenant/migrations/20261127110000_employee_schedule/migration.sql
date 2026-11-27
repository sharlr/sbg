-- Individual working hours and weekend per employee (late / overtime / expected hours use them).
ALTER TABLE employees
  ADD COLUMN work_start VARCHAR(5) NOT NULL DEFAULT '08:00' CHECK (work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD COLUMN work_end VARCHAR(5) NOT NULL DEFAULT '16:00' CHECK (work_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD COLUMN break_minutes SMALLINT NOT NULL DEFAULT 0 CHECK (break_minutes BETWEEN 0 AND 600),
  ADD COLUMN weekend_days SMALLINT[] NOT NULL DEFAULT '{5}';
-- Start from the company weekend.
UPDATE employees SET weekend_days = COALESCE((SELECT weekend_days FROM company_profile LIMIT 1), '{5}');
