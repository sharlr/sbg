-- A cancelled contract invoice must not block regenerating that period.
-- Duplicate protection now applies to live (non-cancelled) invoices only.
DROP INDEX IF EXISTS "documents_contract_id_contract_period_key";
CREATE UNIQUE INDEX "documents_contract_period_live_key" ON "documents" ("contract_id", "contract_period")
  WHERE "contract_id" IS NOT NULL AND "status" <> 'CANCELLED';
