ALTER TABLE "products" ADD COLUMN "minimum_stock" DECIMAL(14,3) NOT NULL DEFAULT 0;
ALTER TABLE "products" ADD CONSTRAINT "products_minimum_stock_nonnegative" CHECK ("minimum_stock" >= 0);

CREATE TABLE "recipes" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "recipes_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "recipe_ingredients" (
  "id" TEXT NOT NULL,
  "commerce_id" TEXT NOT NULL,
  "recipe_id" TEXT NOT NULL,
  "ingredient_product_id" TEXT NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL,
  "unit" VARCHAR(32) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recipe_ingredients_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recipes_commerce_id_id_key" ON "recipes"("commerce_id","id");
CREATE UNIQUE INDEX "recipes_commerce_id_product_id_key" ON "recipes"("commerce_id","product_id");
CREATE INDEX "recipes_commerce_id_is_active_idx" ON "recipes"("commerce_id","is_active");
CREATE UNIQUE INDEX "recipe_ingredients_commerce_id_id_key" ON "recipe_ingredients"("commerce_id","id");
CREATE UNIQUE INDEX "recipe_ingredients_commerce_id_recipe_id_ingredient_product_id_key" ON "recipe_ingredients"("commerce_id","recipe_id","ingredient_product_id");
CREATE INDEX "recipe_ingredients_commerce_id_ingredient_product_id_idx" ON "recipe_ingredients"("commerce_id","ingredient_product_id");
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_commerce_id_product_id_fkey" FOREIGN KEY ("commerce_id","product_id") REFERENCES "products"("commerce_id","id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_commerce_id_fkey" FOREIGN KEY ("commerce_id") REFERENCES "commerces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_commerce_id_recipe_id_fkey" FOREIGN KEY ("commerce_id","recipe_id") REFERENCES "recipes"("commerce_id","id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_commerce_id_ingredient_product_id_fkey" FOREIGN KEY ("commerce_id","ingredient_product_id") REFERENCES "products"("commerce_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_quantity_positive" CHECK ("quantity" > 0);
