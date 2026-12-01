-- Every branch must belong to a company (legal entity).
ALTER TABLE branches ADD COLUMN legal_entity_id UUID REFERENCES legal_entities(id);

-- Tenants with no legal entity yet: create a default one from the company profile, so existing branches can be linked.
INSERT INTO legal_entities (code, name, tax_id, address)
SELECT 'MAIN', legal_name, tax_id, address FROM company_profile
WHERE NOT EXISTS (SELECT 1 FROM legal_entities WHERE deleted_at IS NULL);

-- Link existing branches to the first (oldest) company.
UPDATE branches
SET legal_entity_id = (SELECT id FROM legal_entities WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1)
WHERE legal_entity_id IS NULL;

ALTER TABLE branches ALTER COLUMN legal_entity_id SET NOT NULL;
