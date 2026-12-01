-- Per-tenant outgoing email (SMTP) configuration, editable from Settings. One row.
CREATE TABLE email_settings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  smtp_host    VARCHAR(255),
  smtp_port    INTEGER NOT NULL DEFAULT 587,
  smtp_secure  BOOLEAN NOT NULL DEFAULT FALSE,
  smtp_user    VARCHAR(320),
  smtp_pass_enc TEXT,              -- encrypted at rest; never returned to the client
  mail_from    VARCHAR(320),
  updated_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_by   UUID
);
