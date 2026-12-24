CREATE TYPE "ProductKind" AS ENUM ('GOODS', 'SERVICE');
CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "products" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "sku" VARCHAR(80),
  "barcode" VARCHAR(100),
  "name" VARCHAR(160) NOT NULL,
  "description" VARCHAR(2000),
  "category" VARCHAR(100),
  "kind" "ProductKind" NOT NULL DEFAULT 'GOODS',
  "unit" VARCHAR(32) NOT NULL DEFAULT 'unité',
  "price" DECIMAL(12,2) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "track_inventory" BOOLEAN NOT NULL DEFAULT false,
  "status" "ProductStatus" NOT NULL DEFAULT 'ACTIVE',
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "product_changes" (
  "sequence" BIGSERIAL NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "server_version" INTEGER NOT NULL,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "data" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_changes_pkey" PRIMARY KEY ("sequence")
);
CREATE TABLE "product_mutations" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "device_id" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_mutations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "products_commerce_id_sku_key" ON "products"("commerce_id", "sku");
CREATE UNIQUE INDEX "products_commerce_id_barcode_key" ON "products"("commerce_id", "barcode");
CREATE INDEX "products_commerce_id_status_updated_at_idx" ON "products"("commerce_id", "status", "updated_at");
CREATE INDEX "products_commerce_id_category_idx" ON "products"("commerce_id", "category");
CREATE INDEX "product_changes_commerce_id_sequence_idx" ON "product_changes"("commerce_id", "sequence");
CREATE UNIQUE INDEX "product_mutations_commerce_id_idempotency_key_key" ON "product_mutations"("commerce_id", "idempotency_key");
CREATE INDEX "product_mutations_commerce_id_created_at_idx" ON "product_mutations"("commerce_id", "created_at");
ALTER TABLE "products" ADD CONSTRAINT "products_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_changes" ADD CONSTRAINT "product_changes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_changes" ADD CONSTRAINT "product_changes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_mutations" ADD CONSTRAINT "product_mutations_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
