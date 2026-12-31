ALTER TABLE "orders"
  ADD COLUMN "fulfillment_contact_name" VARCHAR(120),
  ADD COLUMN "fulfillment_phone" VARCHAR(40),
  ADD COLUMN "delivery_address" VARCHAR(500),
  ADD COLUMN "delivery_instructions" VARCHAR(1000),
  ADD COLUMN "pickup_at" TIMESTAMP(3),
  ADD COLUMN "delivery_fee" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_delivery_details_check"
  CHECK (
    ("fulfillment_type" <> 'DELIVERY' OR ("delivery_address" IS NOT NULL AND "fulfillment_phone" IS NOT NULL))
    AND ("delivery_fee" >= 0)
  );

CREATE INDEX "orders_commerce_id_fulfillment_type_status_created_at_idx"
  ON "orders"("commerce_id", "fulfillment_type", "status", "created_at");
