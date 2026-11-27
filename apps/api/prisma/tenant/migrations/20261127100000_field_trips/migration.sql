-- Work-hours trips that are not client visits: buying materials, prospecting, site surveys for future projects…
CREATE TABLE field_trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number VARCHAR(40) NOT NULL UNIQUE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('PURCHASE','PROSPECTING','SITE_SURVEY','DELIVERY','ADMIN','OTHER')),
  destination TEXT NOT NULL,
  contact_name TEXT, contact_phone VARCHAR(40),
  plan TEXT,
  start_at TIMESTAMPTZ(6) NOT NULL, start_device_at TIMESTAMPTZ(6),
  start_lat DECIMAL(9,6), start_lng DECIMAL(9,6), start_accuracy DECIMAL(10,2),
  end_at TIMESTAMPTZ(6), end_device_at TIMESTAMPTZ(6),
  end_lat DECIMAL(9,6), end_lng DECIMAL(9,6), end_accuracy DECIMAL(10,2),
  outcome TEXT,
  amount_spent DECIMAL(18,4) CHECK (amount_spent IS NULL OR amount_spent >= 0),
  capture_mode VARCHAR(20) NOT NULL DEFAULT 'LIVE' CHECK (capture_mode IN ('LIVE','MANUAL')),
  status VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS','SUBMITTED','APPROVED','REJECTED')),
  reviewed_by UUID, reviewed_at TIMESTAMPTZ(6), review_note TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  CHECK (end_at IS NULL OR end_at >= start_at)
);
CREATE INDEX field_trips_employee_idx ON field_trips(employee_id, start_at);
-- Only one open trip per employee.
CREATE UNIQUE INDEX field_trips_one_open ON field_trips(employee_id) WHERE status = 'IN_PROGRESS';
