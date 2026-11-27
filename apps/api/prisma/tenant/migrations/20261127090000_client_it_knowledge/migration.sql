-- Client IT records (inventory, change log, encrypted credentials) and the shared knowledge library.
CREATE TABLE client_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  client_location_id UUID REFERENCES client_locations(id) ON DELETE RESTRICT,
  category VARCHAR(20) NOT NULL DEFAULT 'OTHER',
  name TEXT NOT NULL,
  brand TEXT, model TEXT, serial_number TEXT, ip_address TEXT, hostname TEXT, os_version TEXT,
  installed_at DATE, warranty_end DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','FAULTY','RETIRED')),
  notes TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_by UUID, deleted_at TIMESTAMPTZ(6)
);
CREATE INDEX client_assets_client_id_idx ON client_assets(client_id);

CREATE TABLE client_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  asset_id UUID REFERENCES client_assets(id) ON DELETE RESTRICT,
  change_date DATE NOT NULL,
  change_type VARCHAR(20) NOT NULL,
  description TEXT NOT NULL,
  requested_by TEXT, requested_at DATE,
  performed_by_id UUID REFERENCES employees(id) ON DELETE RESTRICT,
  item_id UUID REFERENCES items(id) ON DELETE RESTRICT,
  quantity DECIMAL(18,4),
  work_order_id UUID REFERENCES work_orders(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_by UUID, deleted_at TIMESTAMPTZ(6)
);
CREATE INDEX client_changes_client_id_idx ON client_changes(client_id, change_date);

CREATE TABLE client_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  asset_id UUID REFERENCES client_assets(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  host TEXT, username TEXT,
  secret_enc TEXT, -- AES-256-GCM envelope; never returned except by the audited reveal endpoint
  notes TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_by UUID, deleted_at TIMESTAMPTZ(6)
);
CREATE INDEX client_credentials_client_id_idx ON client_credentials(client_id);

CREATE TABLE kb_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category VARCHAR(20) NOT NULL DEFAULT 'OTHER',
  problem TEXT, solution TEXT, commands TEXT, tags TEXT,
  expert_id UUID REFERENCES employees(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES clients(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_by UUID, deleted_at TIMESTAMPTZ(6)
);
