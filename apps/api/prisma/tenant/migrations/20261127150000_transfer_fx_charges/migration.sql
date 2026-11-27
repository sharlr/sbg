-- Transfers between accounts in different currencies, with bank charges.
ALTER TABLE bank_transfers
  ADD COLUMN to_currency_code CHAR(3),
  ADD COLUMN to_rate DECIMAL(18,8),
  ADD COLUMN to_amount DECIMAL(18,4),
  ADD COLUMN charges DECIMAL(18,4) NOT NULL DEFAULT 0 CHECK (charges >= 0);
UPDATE bank_transfers SET to_currency_code = currency_code, to_rate = rate, to_amount = amount;
ALTER TABLE bank_transfers ALTER COLUMN to_currency_code SET NOT NULL, ALTER COLUMN to_rate SET NOT NULL, ALTER COLUMN to_amount SET NOT NULL;
