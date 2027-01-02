ALTER TABLE "payments" ADD COLUMN "cash_account_id" TEXT;
ALTER TABLE "cash_transactions" ADD COLUMN "payment_id" TEXT;
ALTER TABLE "cash_transactions" ADD COLUMN "refund_id" TEXT;

ALTER TABLE "payments" ADD CONSTRAINT "payments_commerce_cash_account_fkey"
  FOREIGN KEY ("commerce_id", "cash_account_id") REFERENCES "cash_accounts"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_transactions"
  ADD CONSTRAINT "cash_transactions_commerce_payment_fkey" FOREIGN KEY ("commerce_id", "payment_id") REFERENCES "payments"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "cash_transactions_commerce_refund_fkey" FOREIGN KEY ("commerce_id", "refund_id") REFERENCES "payment_refunds"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "cash_transactions_commerce_payment_key" ON "cash_transactions"("commerce_id", "payment_id");
CREATE UNIQUE INDEX "cash_transactions_commerce_refund_key" ON "cash_transactions"("commerce_id", "refund_id");
CREATE INDEX "payments_commerce_cash_account_created_idx" ON "payments"("commerce_id", "cash_account_id", "created_at");
