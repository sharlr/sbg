-- Date / time display settings: company-wide, with optional per-branch overrides (NULL = use the company's).
ALTER TABLE company_profile
  ADD COLUMN date_format VARCHAR(20) NOT NULL DEFAULT 'DD/MM/YYYY',
  ADD COLUMN time_format VARCHAR(5) NOT NULL DEFAULT '24h' CHECK (time_format IN ('24h','12h'));
ALTER TABLE branches
  ADD COLUMN date_format VARCHAR(20),
  ADD COLUMN time_format VARCHAR(5) CHECK (time_format IS NULL OR time_format IN ('24h','12h')),
  ADD COLUMN timezone VARCHAR(64);
