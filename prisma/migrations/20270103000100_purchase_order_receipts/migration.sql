CREATE TABLE "purchase_order_receipts" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "purchase_order_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "received_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_order_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_order_receipt_lines" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "receipt_id" TEXT NOT NULL,
  "purchase_order_line_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL,
  "unit_cost" DECIMAL(12,4) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_order_receipt_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_order_receipts_commerce_id_id_key" ON "purchase_order_receipts"("commerce_id", "id");
CREATE UNIQUE INDEX "purchase_order_receipts_commerce_id_idempotency_key_key" ON "purchase_order_receipts"("commerce_id", "idempotency_key");
CREATE INDEX "purchase_order_receipts_commerce_id_purchase_order_id_created_at_idx" ON "purchase_order_receipts"("commerce_id", "purchase_order_id", "created_at");
CREATE UNIQUE INDEX "purchase_order_receipt_lines_commerce_id_id_key" ON "purchase_order_receipt_lines"("commerce_id", "id");
CREATE UNIQUE INDEX "purchase_order_receipt_lines_commerce_id_receipt_id_purchase_order_line_id_key" ON "purchase_order_receipt_lines"("commerce_id", "receipt_id", "purchase_order_line_id");
CREATE INDEX "purchase_order_receipt_lines_commerce_id_product_id_created_at_idx" ON "purchase_order_receipt_lines"("commerce_id", "product_id", "created_at");

ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_commerce_id_purchase_order_id_fkey" FOREIGN KEY ("commerce_id", "purchase_order_id") REFERENCES "purchase_orders"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_commerce_id_receipt_id_fkey" FOREIGN KEY ("commerce_id", "receipt_id") REFERENCES "purchase_order_receipts"("commerce_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_commerce_id_purchase_order_line_id_fkey" FOREIGN KEY ("commerce_id", "purchase_order_line_id") REFERENCES "purchase_order_lines"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_commerce_id_product_id_fkey" FOREIGN KEY ("commerce_id", "product_id") REFERENCES "products"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "purchase_order_receipt_lines" ADD CONSTRAINT "purchase_order_receipt_lines_unit_cost_nonnegative" CHECK ("unit_cost" >= 0);
