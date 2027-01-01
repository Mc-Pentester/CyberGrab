CREATE TYPE "SupplierInvoiceStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'VOIDED');
CREATE TYPE "CashTransactionType" AS ENUM ('INCOME', 'EXPENSE');

CREATE TABLE "cash_accounts" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "opening_balance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "cash_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cash_accounts_commerce_id_id_key" ON "cash_accounts"("commerce_id","id");
CREATE UNIQUE INDEX "cash_accounts_commerce_id_name_currency_code_key" ON "cash_accounts"("commerce_id","name","currency_code");
CREATE INDEX "cash_accounts_commerce_id_is_active_idx" ON "cash_accounts"("commerce_id","is_active");
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "supplier_invoices" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "supplier_id" TEXT NOT NULL,
  "purchase_order_id" TEXT,
  "invoice_number" VARCHAR(80) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "subtotal" DECIMAL(12,2) NOT NULL,
  "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "total_amount" DECIMAL(12,2) NOT NULL,
  "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" "SupplierInvoiceStatus" NOT NULL DEFAULT 'UNPAID',
  "issued_at" TIMESTAMP(3) NOT NULL,
  "due_at" TIMESTAMP(3),
  "notes" VARCHAR(1000),
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "supplier_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_invoices_amounts_check" CHECK ("subtotal" >= 0 AND "tax_amount" >= 0 AND "total_amount" > 0 AND "paid_amount" >= 0 AND "paid_amount" <= "total_amount"),
  CONSTRAINT "supplier_invoices_total_check" CHECK ("total_amount" = "subtotal" + "tax_amount")
);
CREATE UNIQUE INDEX "supplier_invoices_commerce_id_id_key" ON "supplier_invoices"("commerce_id","id");
CREATE UNIQUE INDEX "supplier_invoices_commerce_id_supplier_id_invoice_number_key" ON "supplier_invoices"("commerce_id","supplier_id","invoice_number");
CREATE INDEX "supplier_invoices_commerce_id_status_due_at_idx" ON "supplier_invoices"("commerce_id","status","due_at");
CREATE INDEX "supplier_invoices_commerce_id_supplier_id_issued_at_idx" ON "supplier_invoices"("commerce_id","supplier_id","issued_at");
CREATE INDEX "supplier_invoices_commerce_id_purchase_order_id_idx" ON "supplier_invoices"("commerce_id","purchase_order_id");
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_commerce_id_supplier_id_fkey" FOREIGN KEY ("commerce_id","supplier_id") REFERENCES "suppliers"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_commerce_id_purchase_order_id_fkey" FOREIGN KEY ("commerce_id","purchase_order_id") REFERENCES "purchase_orders"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "supplier_invoice_payments" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "cash_account_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "reference" VARCHAR(120),
  "paid_at" TIMESTAMP(3) NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_invoice_payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_invoice_payments_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "supplier_invoice_payments_commerce_id_id_key" ON "supplier_invoice_payments"("commerce_id","id");
CREATE UNIQUE INDEX "supplier_invoice_payments_commerce_id_idempotency_key_key" ON "supplier_invoice_payments"("commerce_id","idempotency_key");
CREATE INDEX "supplier_invoice_payments_commerce_id_invoice_id_paid_at_idx" ON "supplier_invoice_payments"("commerce_id","invoice_id","paid_at");
ALTER TABLE "supplier_invoice_payments" ADD CONSTRAINT "supplier_invoice_payments_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_invoice_payments" ADD CONSTRAINT "supplier_invoice_payments_commerce_id_invoice_id_fkey" FOREIGN KEY ("commerce_id","invoice_id") REFERENCES "supplier_invoices"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_invoice_payments" ADD CONSTRAINT "supplier_invoice_payments_commerce_id_cash_account_id_fkey" FOREIGN KEY ("commerce_id","cash_account_id") REFERENCES "cash_accounts"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "cash_transactions" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "cash_account_id" TEXT NOT NULL,
  "supplier_payment_id" TEXT,
  "type" "CashTransactionType" NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "currency_code" VARCHAR(3) NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "reference" VARCHAR(120),
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cash_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cash_transactions_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "cash_transactions_commerce_id_id_key" ON "cash_transactions"("commerce_id","id");
CREATE UNIQUE INDEX "cash_transactions_commerce_id_supplier_payment_id_key" ON "cash_transactions"("commerce_id","supplier_payment_id");
CREATE INDEX "cash_transactions_commerce_id_cash_account_id_occurred_at_idx" ON "cash_transactions"("commerce_id","cash_account_id","occurred_at");
CREATE INDEX "cash_transactions_commerce_id_type_occurred_at_idx" ON "cash_transactions"("commerce_id","type","occurred_at");
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_commerce_id_cash_account_id_fkey" FOREIGN KEY ("commerce_id","cash_account_id") REFERENCES "cash_accounts"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_commerce_id_supplier_payment_id_fkey" FOREIGN KEY ("commerce_id","supplier_payment_id") REFERENCES "supplier_invoice_payments"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
