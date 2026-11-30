-- Employee residence location (like a client site) to see each employee's focal areas on the map.
ALTER TABLE employees
  ADD COLUMN home_address VARCHAR(500),
  ADD COLUMN latitude NUMERIC(9, 6),
  ADD COLUMN longitude NUMERIC(9, 6);
