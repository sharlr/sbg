-- Document presentation settings (logo, website, default notes on quotations / invoices).
ALTER TABLE "company_profile"
  ADD COLUMN "website" VARCHAR(200),
  ADD COLUMN "logo_data" TEXT,
  ADD COLUMN "invoice_notes" TEXT,
  ADD COLUMN "quote_notes" TEXT;
