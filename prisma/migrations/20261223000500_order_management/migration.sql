CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'IN_PREPARATION', 'READY', 'COMPLETED', 'CANCELLED');
CREATE TYPE "OrderFulfillmentType" AS ENUM ('COUNTER', 'PICKUP', 'DELIVERY', 'DINE_IN', 'SERVICE');

CREATE TABLE "orders" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "order_number" VARCHAR(32) NOT NULL,
  "customer_id" TEXT,
  "status" "OrderStatus" NOT NULL DEFAULT 'DRAFT',
  "fulfillment_type" "OrderFulfillmentType" NOT NULL DEFAULT 'COUNTER',
  "note" VARCHAR(1000),
  "currency_code" VARCHAR(3) NOT NULL,
  "subtotal" DECIMAL(12,2) NOT NULL,
  "total" DECIMAL(12,2) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "order_lines" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "product_id" TEXT,
  "product_name" VARCHAR(160) NOT NULL,
  "sku" VARCHAR(80),
  "quantity" DECIMAL(14,3) NOT NULL,
  "unit" VARCHAR(32) NOT NULL,
  "unit_price" DECIMAL(12,2) NOT NULL,
  "line_total" DECIMAL(12,2) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_lines_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "order_lines_price_nonnegative" CHECK ("unit_price" >= 0 AND "line_total" >= 0)
);
CREATE TABLE "order_changes" (
  "sequence" BIGSERIAL NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "server_version" INTEGER NOT NULL,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "data" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_changes_pkey" PRIMARY KEY ("sequence")
);
CREATE TABLE "order_mutations" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "device_id" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_mutations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "orders_commerce_id_id_key" ON "orders"("commerce_id", "id");
CREATE UNIQUE INDEX "orders_commerce_id_order_number_key" ON "orders"("commerce_id", "order_number");
CREATE INDEX "orders_commerce_id_status_created_at_idx" ON "orders"("commerce_id", "status", "created_at");
CREATE INDEX "orders_commerce_id_customer_id_created_at_idx" ON "orders"("commerce_id", "customer_id", "created_at");
CREATE UNIQUE INDEX "order_lines_commerce_id_id_key" ON "order_lines"("commerce_id", "id");
CREATE INDEX "order_lines_commerce_id_order_id_idx" ON "order_lines"("commerce_id", "order_id");
CREATE INDEX "order_lines_commerce_id_product_id_idx" ON "order_lines"("commerce_id", "product_id");
CREATE INDEX "order_changes_commerce_id_sequence_idx" ON "order_changes"("commerce_id", "sequence");
CREATE UNIQUE INDEX "order_mutations_commerce_id_idempotency_key_key" ON "order_mutations"("commerce_id", "idempotency_key");
CREATE INDEX "order_mutations_commerce_id_created_at_idx" ON "order_mutations"("commerce_id", "created_at");

ALTER TABLE "orders" ADD CONSTRAINT "orders_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_commerce_id_customer_id_fkey" FOREIGN KEY ("commerce_id", "customer_id") REFERENCES "customers"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_commerce_id_order_id_fkey" FOREIGN KEY ("commerce_id", "order_id") REFERENCES "orders"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_commerce_id_product_id_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_changes" ADD CONSTRAINT "order_changes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_changes" ADD CONSTRAINT "order_changes_commerce_id_order_id_fkey" FOREIGN KEY ("commerce_id", "order_id") REFERENCES "orders"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_mutations" ADD CONSTRAINT "order_mutations_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
