import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
  if (!hasPermission(session.membership.role, "inventory.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers: noStore });
  const recipes = await prisma.recipe.findMany({
    where: { commerceId: session.commerce.id },
    include: { product: { select: { id: true, name: true, sku: true } },
      ingredients: { include: { ingredient: { select: { id: true, name: true, unit: true, trackInventory: true } } } } },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ recipes: recipes.map((recipe) => ({
    id: recipe.id, productId: recipe.productId, productName: recipe.product.name, name: recipe.name, isActive: recipe.isActive,
    ingredients: recipe.ingredients.map((line) => ({ productId: line.ingredientProductId, name: line.ingredient.name,
      quantity: line.quantity.toFixed(3), unit: line.unit })),
  })) }, { headers: noStore });
}

export async function PUT(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers: noStore }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Recette invalide." }, { status: 400, headers: noStore });
  const value = body as Record<string, unknown>;
  const productId = typeof value.productId === "string" ? value.productId.trim() : "";
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const raw = value.ingredients;
  if (!productId || productId.length > 128 || !name || name.length > 160 || !Array.isArray(raw) || raw.length < 1 || raw.length > 100) {
    return NextResponse.json({ error: "Nom, produit vendu et au moins un ingrédient sont requis." }, { status: 400, headers: noStore });
  }
  const seen = new Set<string>();
  const ingredients: Array<{ productId: string; quantity: Prisma.Decimal; unit: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return NextResponse.json({ error: "Ingrédient invalide." }, { status: 400, headers: noStore });
    const row = item as Record<string, unknown>;
    const id = typeof row.productId === "string" ? row.productId.trim() : "";
    const quantity = typeof row.quantity === "string" || typeof row.quantity === "number" ? String(row.quantity) : "";
    const unit = typeof row.unit === "string" ? row.unit.trim() : "";
    if (!id || id === productId || seen.has(id) || !/^\d{1,11}(?:\.\d{1,3})?$/.test(quantity) ||
        new Prisma.Decimal(quantity).lte(0) || !unit || unit.length > 32) {
      return NextResponse.json({ error: "Chaque ingrédient doit avoir un produit distinct, une quantité positive et une unité valide." }, { status: 400, headers: noStore });
    }
    seen.add(id); ingredients.push({ productId: id, quantity: new Prisma.Decimal(quantity), unit });
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', session.commerce.id);
      const soldProduct = await tx.product.findFirst({ where: { id: productId, commerceId: session.commerce.id, deletedAt: null, status: "ACTIVE" } });
      if (!soldProduct) throw new Error("Produit vendu introuvable.");
      const ingredientProducts = await tx.product.findMany({ where: { commerceId: session.commerce.id,
        id: { in: ingredients.map((line) => line.productId) }, deletedAt: null, status: "ACTIVE", kind: "GOODS", trackInventory: true },
        select: { id: true, unit: true } });
      if (ingredientProducts.length !== ingredients.length) throw new Error("Tous les ingrédients doivent être des produits actifs suivis en stock.");
      const productById = new Map(ingredientProducts.map((product) => [product.id, product]));
      if (ingredients.some((line) => productById.get(line.productId)?.unit !== line.unit)) {
        throw new Error("L’unité de chaque ingrédient doit correspondre à son unité de stock.");
      }
      const recipe = await tx.recipe.upsert({
        where: { commerceId_productId: { commerceId: session.commerce.id, productId } },
        create: { id: randomUUID(), commerceId: session.commerce.id, productId, name, ingredients: { create: ingredients.map((line) => ({
          id: randomUUID(), commerceId: session.commerce.id, ingredientProductId: line.productId, quantity: line.quantity, unit: line.unit,
        })) } },
        update: { name, isActive: true, version: { increment: 1 }, ingredients: { deleteMany: {}, create: ingredients.map((line) => ({
          id: randomUUID(), commerceId: session.commerce.id, ingredientProductId: line.productId, quantity: line.quantity, unit: line.unit,
        })) } },
        include: { ingredients: true },
      });
      await tx.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id, action: "inventory.recipe.save",
        entityType: "recipe", entityId: recipe.id, metadata: { productId, ingredientCount: ingredients.length } } });
      return recipe;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ recipe: { id: result.id, productId: result.productId, name: result.name, ingredientCount: result.ingredients.length } }, { headers: noStore });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Enregistrement de la recette impossible." }, { status: 400, headers: noStore });
  }
}
