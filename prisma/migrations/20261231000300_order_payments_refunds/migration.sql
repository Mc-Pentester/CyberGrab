CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_MONEY', 'OTHER');
CREATE TYPE "PaymentStatus" AS ENUM ('CAPTURED', 'VOIDED');

CREATE TABLE "payments" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "reference" VARCHAR(120),
  "status" "PaymentStatus" NOT NULL DEFAULT 'CAPTURED',
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payments_order_fkey" FOREIGN KEY ("commerce_id", "order_id") REFERENCES "orders"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payments_commerce_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payments_commerce_idempotency_key_key" ON "payments"("commerce_id", "idempotency_key");
CREATE UNIQUE INDEX "payments_commerce_id_key" ON "payments"("commerce_id", "id");
CREATE INDEX "payments_commerce_order_created_idx" ON "payments"("commerce_id", "order_id", "created_at");

CREATE TABLE "payment_refunds" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "payment_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_refunds_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payment_refunds_payment_fkey" FOREIGN KEY ("commerce_id", "payment_id") REFERENCES "payments"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_refunds_commerce_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payment_refunds_commerce_idempotency_key_key" ON "payment_refunds"("commerce_id", "idempotency_key");
CREATE UNIQUE INDEX "payment_refunds_commerce_id_key" ON "payment_refunds"("commerce_id", "id");
CREATE INDEX "payment_refunds_commerce_payment_created_idx" ON "payment_refunds"("commerce_id", "payment_id", "created_at");
