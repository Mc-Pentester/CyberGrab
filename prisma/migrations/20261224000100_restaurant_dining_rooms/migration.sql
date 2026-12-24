CREATE TYPE "DiningTableStatus" AS ENUM ('FREE', 'OCCUPIED', 'RESERVED', 'CLEANING');

CREATE TABLE "dining_areas" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" VARCHAR(500),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "dining_areas_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "dining_tables" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "area_id" TEXT NOT NULL,
  "label" VARCHAR(40) NOT NULL,
  "capacity" INTEGER NOT NULL DEFAULT 2,
  "status" "DiningTableStatus" NOT NULL DEFAULT 'FREE',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "dining_tables_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dining_tables_capacity_positive" CHECK ("capacity" > 0)
);
CREATE TABLE "dining_changes" (
  "sequence" BIGSERIAL NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "entity" VARCHAR(20) NOT NULL,
  "entity_id" TEXT NOT NULL,
  "server_version" INTEGER NOT NULL,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "data" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dining_changes_pkey" PRIMARY KEY ("sequence")
);
CREATE TABLE "dining_mutations" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "device_id" VARCHAR(128) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dining_mutations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "dining_areas_commerce_id_id_key" ON "dining_areas"("commerce_id", "id");
CREATE UNIQUE INDEX "dining_areas_commerce_id_name_key" ON "dining_areas"("commerce_id", "name");
CREATE INDEX "dining_areas_commerce_id_updated_at_idx" ON "dining_areas"("commerce_id", "updated_at");
CREATE UNIQUE INDEX "dining_tables_commerce_id_id_key" ON "dining_tables"("commerce_id", "id");
CREATE UNIQUE INDEX "dining_tables_commerce_id_area_id_label_key" ON "dining_tables"("commerce_id", "area_id", "label");
CREATE INDEX "dining_tables_commerce_id_area_id_status_idx" ON "dining_tables"("commerce_id", "area_id", "status");
CREATE INDEX "dining_tables_commerce_id_updated_at_idx" ON "dining_tables"("commerce_id", "updated_at");
CREATE INDEX "dining_changes_commerce_id_sequence_idx" ON "dining_changes"("commerce_id", "sequence");
CREATE UNIQUE INDEX "dining_mutations_commerce_id_idempotency_key_key" ON "dining_mutations"("commerce_id", "idempotency_key");
CREATE INDEX "dining_mutations_commerce_id_created_at_idx" ON "dining_mutations"("commerce_id", "created_at");
ALTER TABLE "dining_areas" ADD CONSTRAINT "dining_areas_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_commerce_id_area_id_fkey" FOREIGN KEY ("commerce_id", "area_id") REFERENCES "dining_areas"("commerce_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "dining_changes" ADD CONSTRAINT "dining_changes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_mutations" ADD CONSTRAINT "dining_mutations_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
