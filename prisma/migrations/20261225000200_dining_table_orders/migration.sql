CREATE TYPE "DiningVisitStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "DiningServiceRequestType" AS ENUM ('WAITER', 'BILL');
CREATE TYPE "DiningServiceRequestStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

ALTER TABLE "orders"
  ADD COLUMN "table_id" TEXT,
  ADD COLUMN "dining_visit_id" TEXT,
  ADD COLUMN "guest_name" VARCHAR(80);

ALTER TABLE "order_lines" ADD COLUMN "note" VARCHAR(500);

CREATE TABLE "dining_visits" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "table_id" TEXT NOT NULL,
  "status" "DiningVisitStatus" NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMP(3),
  CONSTRAINT "dining_visits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dining_visits_commerce_id_id_key" UNIQUE ("commerce_id","id")
);

CREATE TABLE "dining_service_requests" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "table_id" TEXT NOT NULL,
  "dining_visit_id" TEXT NOT NULL,
  "type" "DiningServiceRequestType" NOT NULL,
  "status" "DiningServiceRequestStatus" NOT NULL DEFAULT 'OPEN',
  "guest_name" VARCHAR(80),
  "idempotency_key" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "dining_service_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dining_guest_mutations" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dining_guest_mutations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dining_visits_one_open_per_table" ON "dining_visits"("commerce_id","table_id") WHERE "status" = 'OPEN';
CREATE INDEX "dining_visits_commerce_id_table_id_status_idx" ON "dining_visits"("commerce_id","table_id","status");
CREATE UNIQUE INDEX "dining_service_requests_commerce_id_idempotency_key_key" ON "dining_service_requests"("commerce_id","idempotency_key");
CREATE INDEX "dining_service_requests_commerce_id_status_created_at_idx" ON "dining_service_requests"("commerce_id","status","created_at");
CREATE INDEX "dining_service_requests_commerce_id_table_id_created_at_idx" ON "dining_service_requests"("commerce_id","table_id","created_at");
CREATE UNIQUE INDEX "dining_guest_mutations_commerce_id_idempotency_key_key" ON "dining_guest_mutations"("commerce_id","idempotency_key");
CREATE INDEX "dining_guest_mutations_commerce_id_created_at_idx" ON "dining_guest_mutations"("commerce_id","created_at");
CREATE INDEX "orders_commerce_id_table_id_created_at_idx" ON "orders"("commerce_id","table_id","created_at");

ALTER TABLE "dining_visits" ADD CONSTRAINT "dining_visits_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_visits" ADD CONSTRAINT "dining_visits_commerce_id_table_id_fkey" FOREIGN KEY ("commerce_id","table_id") REFERENCES "dining_tables"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_commerce_id_table_id_fkey" FOREIGN KEY ("commerce_id","table_id") REFERENCES "dining_tables"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_commerce_id_dining_visit_id_fkey" FOREIGN KEY ("commerce_id","dining_visit_id") REFERENCES "dining_visits"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "dining_service_requests" ADD CONSTRAINT "dining_service_requests_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_service_requests" ADD CONSTRAINT "dining_service_requests_commerce_id_table_id_fkey" FOREIGN KEY ("commerce_id","table_id") REFERENCES "dining_tables"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "dining_service_requests" ADD CONSTRAINT "dining_service_requests_commerce_id_dining_visit_id_fkey" FOREIGN KEY ("commerce_id","dining_visit_id") REFERENCES "dining_visits"("commerce_id","id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_guest_mutations" ADD CONSTRAINT "dining_guest_mutations_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
