-- Materials used on a visit leave stock through a delivery note linked to the visit (one per visit).
ALTER TABLE delivery_notes ADD COLUMN visit_id UUID UNIQUE REFERENCES client_visits(id) ON DELETE RESTRICT;
