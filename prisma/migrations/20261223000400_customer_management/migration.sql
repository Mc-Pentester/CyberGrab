CREATE TABLE "customers" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "email" VARCHAR(254),
  "phone" VARCHAR(40),
  "address" VARCHAR(500),
  "tax_id" VARCHAR(80),
  "notes" VARCHAR(2000),
  "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "customer_changes" (
  "sequence" BIGSERIAL NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "server_version" INTEGER NOT NULL,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "data" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_changes_pkey" PRIMARY KEY ("sequence")
);
CREATE TABLE "customer_mutations" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "device_id" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_mutations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customers_commerce_id_id_key" ON "customers"("commerce_id", "id");
CREATE INDEX "customers_commerce_id_name_idx" ON "customers"("commerce_id", "name");
CREATE INDEX "customers_commerce_id_updated_at_idx" ON "customers"("commerce_id", "updated_at");
CREATE INDEX "customer_changes_commerce_id_sequence_idx" ON "customer_changes"("commerce_id", "sequence");
CREATE UNIQUE INDEX "customer_mutations_commerce_id_idempotency_key_key" ON "customer_mutations"("commerce_id", "idempotency_key");
CREATE INDEX "customer_mutations_commerce_id_created_at_idx" ON "customer_mutations"("commerce_id", "created_at");
ALTER TABLE "customers" ADD CONSTRAINT "customers_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_changes" ADD CONSTRAINT "customer_changes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_changes" ADD CONSTRAINT "customer_changes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_mutations" ADD CONSTRAINT "customer_mutations_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
