CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

CREATE TABLE "suppliers" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "contact_name" VARCHAR(120),
  "email" VARCHAR(254),
  "phone" VARCHAR(40),
  "address" VARCHAR(500),
  "notes" VARCHAR(1000),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_orders" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "supplier_id" TEXT NOT NULL,
  "order_number" VARCHAR(40) NOT NULL,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "currency_code" VARCHAR(3) NOT NULL,
  "notes" VARCHAR(1000),
  "ordered_at" TIMESTAMP(3),
  "expected_at" TIMESTAMP(3),
  "received_at" TIMESTAMP(3),
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_order_lines" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "purchase_order_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "ordered_quantity" DECIMAL(14,3) NOT NULL,
  "received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
  "unit_cost" DECIMAL(12,4) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "suppliers_commerce_id_id_key" ON "suppliers"("commerce_id", "id");
CREATE UNIQUE INDEX "suppliers_commerce_id_name_key" ON "suppliers"("commerce_id", "name");
CREATE INDEX "suppliers_commerce_id_is_active_name_idx" ON "suppliers"("commerce_id", "is_active", "name");
CREATE UNIQUE INDEX "purchase_orders_commerce_id_id_key" ON "purchase_orders"("commerce_id", "id");
CREATE UNIQUE INDEX "purchase_orders_commerce_id_order_number_key" ON "purchase_orders"("commerce_id", "order_number");
CREATE INDEX "purchase_orders_commerce_id_status_created_at_idx" ON "purchase_orders"("commerce_id", "status", "created_at");
CREATE INDEX "purchase_orders_commerce_id_supplier_id_created_at_idx" ON "purchase_orders"("commerce_id", "supplier_id", "created_at");
CREATE UNIQUE INDEX "purchase_order_lines_commerce_id_id_key" ON "purchase_order_lines"("commerce_id", "id");
CREATE UNIQUE INDEX "purchase_order_lines_commerce_id_purchase_order_id_product_id_key" ON "purchase_order_lines"("commerce_id", "purchase_order_id", "product_id");
CREATE INDEX "purchase_order_lines_commerce_id_product_id_idx" ON "purchase_order_lines"("commerce_id", "product_id");

ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_commerce_id_supplier_id_fkey" FOREIGN KEY ("commerce_id", "supplier_id") REFERENCES "suppliers"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_commerce_id_purchase_order_id_fkey" FOREIGN KEY ("commerce_id", "purchase_order_id") REFERENCES "purchase_orders"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_commerce_id_product_id_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_ordered_quantity_positive" CHECK ("ordered_quantity" > 0);
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_received_quantity_valid" CHECK ("received_quantity" >= 0 AND "received_quantity" <= "ordered_quantity");
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_unit_cost_nonnegative" CHECK ("unit_cost" >= 0);
