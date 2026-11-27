-- Discount on support contracts, carried onto every generated invoice.
ALTER TABLE "client_contracts"
  ADD COLUMN "discount_type" VARCHAR(10),
  ADD COLUMN "discount_value" DECIMAL(18,4),
  ADD CONSTRAINT "client_contracts_discount_check" CHECK (
    ("discount_type" IS NULL OR "discount_type" IN ('PERCENT','AMOUNT')) AND ("discount_value" IS NULL OR "discount_value" >= 0));
