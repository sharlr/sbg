-- Reminder created automatically when a work order is assigned.
ALTER TABLE tasks ADD COLUMN work_order_id UUID REFERENCES work_orders(id) ON DELETE SET NULL;
CREATE INDEX tasks_work_order_id_idx ON tasks(work_order_id);
