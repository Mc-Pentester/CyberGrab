import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  const orders = await prisma.purchaseOrder.findMany({ where: { commerceId: session.commerce.id },
    include: { supplier: { select: { id: true, name: true } }, lines: { include: { product: { select: { id: true, name: true, unit: true } } } },
      receipts: { include: { lines: true }, orderBy: { createdAt: "desc" } } },
    orderBy: [{ createdAt: "desc" }, { orderNumber: "desc" }], take: 100 });
  return NextResponse.json({ orders: orders.map(order => ({ ...order, lines: order.lines.map(line => ({
    ...line, orderedQuantity: line.orderedQuantity.toFixed(3), receivedQuantity: line.receivedQuantity.toFixed(3), unitCost: line.unitCost.toFixed(4)
  })), receipts: order.receipts.map(receipt => ({ ...receipt, lines: receipt.lines.map(line => ({
    ...line, quantity: line.quantity.toFixed(3), unitCost: line.unitCost.toFixed(4)
  })) })) })) }, { headers });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Commande invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const supplierId = typeof value.supplierId === "string" ? value.supplierId.trim() : "";
  const currencyCode = typeof value.currencyCode === "string" ? value.currencyCode.trim().toUpperCase() : "";
  const notes = typeof value.notes === "string" ? value.notes.trim() : null;
  const expectedAt = typeof value.expectedAt === "string" && value.expectedAt ? new Date(value.expectedAt) : null;
  const rawLines = value.lines;
  if (!supplierId || supplierId.length > 128 || !/^[A-Z]{3}$/.test(currencyCode) || (notes && notes.length > 1000) ||
      (expectedAt && !Number.isFinite(expectedAt.getTime())) || !Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 100) {
    return NextResponse.json({ error: "Fournisseur, devise et au moins une ligne valide sont requis." }, { status: 400, headers });
  }
  const seen = new Set<string>();
  const lines: Array<{ productId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal }> = [];
  try {
    for (const raw of rawLines) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Ligne de commande invalide.");
      const line = raw as Record<string, unknown>;
      const productId = typeof line.productId === "string" ? line.productId.trim() : "";
      const quantity = typeof line.quantity === "string" || typeof line.quantity === "number" ? String(line.quantity) : "";
      const unitCost = typeof line.unitCost === "string" || typeof line.unitCost === "number" ? String(line.unitCost) : "";
      if (!productId || seen.has(productId) || !/^\d{1,11}(?:\.\d{1,3})?$/.test(quantity) ||
          !/^\d{1,10}(?:\.\d{1,4})?$/.test(unitCost) || new Prisma.Decimal(quantity).lte(0) || new Prisma.Decimal(unitCost).isNegative()) {
        throw new Error("Chaque ligne doit avoir un produit distinct, une quantité positive et un coût valide.");
      }
      seen.add(productId);
      lines.push({ productId, quantity: new Prisma.Decimal(quantity), unitCost: new Prisma.Decimal(unitCost) });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Lignes invalides." }, { status: 400, headers });
  }
  try {
    const order = await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', session.commerce.id);
      const supplier = await tx.supplier.findFirst({ where: { id: supplierId, commerceId: session.commerce.id, isActive: true } });
      if (!supplier) throw new Error("Fournisseur actif introuvable.");
      const products = await tx.product.findMany({ where: { commerceId: session.commerce.id, id: { in: lines.map(line => line.productId) },
        deletedAt: null, status: "ACTIVE", kind: "GOODS", trackInventory: true }, select: { id: true } });
      if (products.length !== lines.length) throw new Error("Chaque article doit être un produit actif suivi en stock.");
      const last = await tx.purchaseOrder.findFirst({ where: { commerceId: session.commerce.id }, orderBy: { createdAt: "desc" }, select: { orderNumber: true } });
      const next = last ? Number(last.orderNumber.replace(/^BC-/, "")) + 1 : 1;
      if (!Number.isSafeInteger(next) || next < 1) throw new Error("Numérotation des commandes à vérifier.");
      const orderNumber = "BC-" + String(next).padStart(6, "0");
      const created = await tx.purchaseOrder.create({ data: { id: randomUUID(), commerceId: session.commerce.id, supplierId, orderNumber,
        status: "ORDERED", currencyCode, notes, expectedAt, orderedAt: new Date(), createdBy: session.user.id,
        lines: { create: lines.map(line => ({ id: randomUUID(), commerceId: session.commerce.id, productId: line.productId,
          orderedQuantity: line.quantity, unitCost: line.unitCost })) } },
        include: { supplier: { select: { id: true, name: true } }, lines: { include: { product: { select: { id: true, name: true, unit: true } } } } } });
      await tx.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id, action: "inventory.purchase_order.create",
        entityType: "purchase_order", entityId: created.id, metadata: { orderNumber, supplierId, lineCount: lines.length, currencyCode } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ order }, { status: 201, headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Création de la commande impossible." }, { status: 400, headers });
  }
}
