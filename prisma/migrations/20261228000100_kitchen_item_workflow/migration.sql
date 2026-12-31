CREATE TYPE "KitchenItemStatus" AS ENUM ('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED');

ALTER TABLE "order_lines"
  ADD COLUMN "kitchen_status" "KitchenItemStatus" NOT NULL DEFAULT 'NEW',
  ADD COLUMN "kitchen_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "kitchen_accepted_at" TIMESTAMP(3),
  ADD COLUMN "kitchen_started_at" TIMESTAMP(3),
  ADD COLUMN "kitchen_ready_at" TIMESTAMP(3),
  ADD COLUMN "kitchen_served_at" TIMESTAMP(3);

CREATE INDEX "order_lines_commerce_id_kitchen_status_created_at_idx"
  ON "order_lines"("commerce_id", "kitchen_status", "created_at");
