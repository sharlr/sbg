-- Client inventory categories become a list the business manages.
CREATE TABLE asset_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) UNIQUE, -- the original fixed code, kept for seeded rows
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), created_by UUID,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_by UUID, deleted_at TIMESTAMPTZ(6)
);
CREATE UNIQUE INDEX asset_categories_name_live ON asset_categories (lower(name)) WHERE deleted_at IS NULL;
INSERT INTO asset_categories (code, name) VALUES
  ('SERVER','Server'), ('PC','PC'), ('LAPTOP','Laptop'), ('FIREWALL','Firewall'), ('ROUTER','Router'), ('SWITCH','Switch'),
  ('ACCESS_POINT','Access point'), ('NAS','NAS / storage'), ('PRINTER','Printer'), ('CCTV','CCTV'), ('PHONE','Phone / IP phone'),
  ('UPS','UPS'), ('SOFTWARE','Software'), ('LICENSE','License'), ('CLOUD','Cloud service'), ('OTHER','Other');

ALTER TABLE client_assets ADD COLUMN category_id UUID REFERENCES asset_categories(id) ON DELETE RESTRICT;
UPDATE client_assets a SET category_id = c.id FROM asset_categories c WHERE c.code = a.category;
UPDATE client_assets SET category_id = (SELECT id FROM asset_categories WHERE code = 'OTHER') WHERE category_id IS NULL;
ALTER TABLE client_assets ALTER COLUMN category_id SET NOT NULL;
ALTER TABLE client_assets DROP COLUMN category;
CREATE INDEX client_assets_category_idx ON client_assets(category_id);
