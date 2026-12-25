ALTER TABLE "dining_tables"
  ADD COLUMN "qr_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "dining_tables"
  ADD CONSTRAINT "dining_tables_qr_version_positive" CHECK ("qr_version" > 0);
