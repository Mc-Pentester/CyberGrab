CREATE TABLE "inventory_balances" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "inventory_movements" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "device_id" VARCHAR(128) NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "type" VARCHAR(24) NOT NULL,
  "quantity_delta" DECIMAL(14,3) NOT NULL,
  "quantity_after" DECIMAL(14,3) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "reference" VARCHAR(120),
  "version" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "inventory_changes" (
  "sequence" BIGSERIAL NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "server_version" INTEGER NOT NULL,
  "data" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_changes_pkey" PRIMARY KEY ("sequence")
);
CREATE UNIQUE INDEX "products_commerce_id_id_key" ON "products"("commerce_id", "id");
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_quantity_nonnegative" CHECK ("quantity" >= 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_type_check" CHECK ("type" IN ('RECEIPT', 'ISSUE', 'ADJUSTMENT', 'COUNT'));
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_delta_nonzero" CHECK ("quantity_delta" <> 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_quantity_nonnegative" CHECK ("quantity_after" >= 0);
CREATE UNIQUE INDEX "inventory_balances_commerce_id_product_id_key" ON "inventory_balances"("commerce_id", "product_id");
CREATE INDEX "inventory_balances_commerce_id_updated_at_idx" ON "inventory_balances"("commerce_id", "updated_at");
CREATE UNIQUE INDEX "inventory_movements_commerce_id_idempotency_key_key" ON "inventory_movements"("commerce_id", "idempotency_key");
CREATE INDEX "inventory_movements_commerce_id_product_id_created_at_idx" ON "inventory_movements"("commerce_id", "product_id", "created_at");
CREATE INDEX "inventory_movements_commerce_id_created_at_idx" ON "inventory_movements"("commerce_id", "created_at");
CREATE INDEX "inventory_changes_commerce_id_sequence_idx" ON "inventory_changes"("commerce_id", "sequence");
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_commerce_product_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_commerce_product_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_changes" ADD CONSTRAINT "inventory_changes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_changes" ADD CONSTRAINT "inventory_changes_commerce_product_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
