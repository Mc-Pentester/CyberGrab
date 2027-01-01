import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function PUT(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers: noStore }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Seuil invalide." }, { status: 400, headers: noStore });
  const value = body as Record<string, unknown>;
  const productId = typeof value.productId === "string" ? value.productId.trim() : "";
  const raw = typeof value.minimumStock === "string" || typeof value.minimumStock === "number" ? String(value.minimumStock) : "";
  if (!productId || productId.length > 128 || !/^\d{1,11}(?:\.\d{1,3})?$/.test(raw)) {
    return NextResponse.json({ error: "Produit ou seuil invalide." }, { status: 400, headers: noStore });
  }
  const minimumStock = new Prisma.Decimal(raw);
  if (minimumStock.isNegative()) return NextResponse.json({ error: "Le seuil ne peut pas être négatif." }, { status: 400, headers: noStore });
  const product = await prisma.product.updateMany({ where: { id: productId, commerceId: session.commerce.id, deletedAt: null, kind: "GOODS", trackInventory: true },
    data: { minimumStock } });
  if (product.count !== 1) return NextResponse.json({ error: "Produit suivi en stock introuvable." }, { status: 404, headers: noStore });
  await prisma.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id, action: "inventory.threshold.update",
    entityType: "inventory", entityId: productId, metadata: { minimumStock: minimumStock.toFixed(3) } } });
  return NextResponse.json({ productId, minimumStock: minimumStock.toFixed(3) }, { headers: noStore });
}
