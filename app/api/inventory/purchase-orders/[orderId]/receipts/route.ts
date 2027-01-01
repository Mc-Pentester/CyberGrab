import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

type ReceiptLineInput = { lineId: string; quantity: Prisma.Decimal };

function hashPayload(orderId: string, lines: ReceiptLineInput[]) {
  return createHash("sha256").update(JSON.stringify({
    orderId,
    lines: lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.toFixed(3) }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId))
  })).digest("hex");
}

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });

  const { orderId } = await context.params;
  if (!orderId || orderId.length > 128) return NextResponse.json({ error: "Commande invalide." }, { status: 400, headers });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Réception invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const idempotencyKey = typeof value.idempotencyKey === "string" ? value.idempotencyKey.trim() : "";
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey) || !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 100) {
    return NextResponse.json({ error: "Une clé d’idempotence et au moins une ligne sont requises." }, { status: 400, headers });
  }

  const seen = new Set<string>();
  const lines: ReceiptLineInput[] = [];
  try {
    for (const raw of value.lines) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Ligne de réception invalide.");
      const line = raw as Record<string, unknown>;
      const lineId = typeof line.lineId === "string" ? line.lineId.trim() : "";
      const quantityText = typeof line.quantity === "string" || typeof line.quantity === "number" ? String(line.quantity) : "";
      if (!lineId || lineId.length > 128 || seen.has(lineId) || !/^\d{1,11}(?:\.\d{1,3})?$/.test(quantityText)) {
        throw new Error("Chaque ligne doit avoir un identifiant distinct et une quantité positive valide.");
      }
      const quantity = new Prisma.Decimal(quantityText);
      if (!quantity.isPositive()) throw new Error("La quantité reçue doit être supérieure à zéro.");
      seen.add(lineId);
      lines.push({ lineId, quantity });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Lignes invalides." }, { status: 400, headers });
  }

  const payloadHash = hashPayload(orderId, lines);
  try {
    const result = await prisma.$transaction(async tx => {
      // Sérialise les réceptions et les mouvements du commerce pour éviter les doubles incréments.
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', session.commerce.id);

      const previous = await tx.purchaseOrderReceipt.findFirst({
        where: { commerceId: session.commerce.id, idempotencyKey },
        include: { lines: true }
      });
      if (previous) {
        if (previous.payloadHash !== payloadHash) throw new Error("IDEMPOTENCY_CONFLICT");
        return { duplicate: true, receiptId: previous.id, createdAt: previous.createdAt.toISOString(), status: "duplicate" as const };
      }

      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, commerceId: session.commerce.id },
        include: { lines: { include: { product: { select: { id: true, name: true, sku: true, unit: true, minimumStock: true, status: true, kind: true, trackInventory: true, deletedAt: true } } } } }
      });
      if (!order) throw new Error("Commande d’approvisionnement introuvable.");
      if (order.status !== "ORDERED" && order.status !== "PARTIALLY_RECEIVED") throw new Error("Cette commande ne peut plus être réceptionnée.");

      const orderLines = new Map(order.lines.map(line => [line.id, line]));
      if (lines.some(line => !orderLines.has(line.lineId))) throw new Error("Une ligne ne correspond pas à cette commande.");

      const receipt = await tx.purchaseOrderReceipt.create({
        data: { id: randomUUID(), commerceId: session.commerce.id, purchaseOrderId: order.id, idempotencyKey, payloadHash, receivedBy: session.user.id }
      });

      for (const input of lines) {
        const line = orderLines.get(input.lineId)!;
        const remaining = line.orderedQuantity.minus(line.receivedQuantity);
        if (!input.quantity.lte(remaining)) throw new Error("La quantité reçue dépasse la quantité encore attendue.");
        const product = line.product;
        if (product.deletedAt || product.status !== "ACTIVE" || product.kind !== "GOODS" || !product.trackInventory) {
          throw new Error("Un article de la commande n’est plus suivi en stock.");
        }

        const current = await tx.inventoryBalance.findUnique({
          where: { commerceId_productId: { commerceId: session.commerce.id, productId: product.id } }
        });
        const before = current?.quantity ?? new Prisma.Decimal(0);
        const after = before.plus(input.quantity);
        const version = (current?.version ?? 0) + 1;
        const balance = await tx.inventoryBalance.upsert({
          where: { commerceId_productId: { commerceId: session.commerce.id, productId: product.id } },
          create: { commerceId: session.commerce.id, productId: product.id, quantity: after, version },
          update: { quantity: after, version }
        });

        await tx.purchaseOrderReceiptLine.create({
          data: { id: randomUUID(), commerceId: session.commerce.id, receiptId: receipt.id,
            purchaseOrderLineId: line.id, productId: product.id, quantity: input.quantity, unitCost: line.unitCost }
        });
        await tx.purchaseOrderLine.update({
          where: { commerceId_id: { commerceId: session.commerce.id, id: line.id } },
          data: { receivedQuantity: { increment: input.quantity } }
        });

        const movementId = randomUUID();
        await tx.inventoryMovement.create({
          data: { id: movementId, commerceId: session.commerce.id, productId: product.id, actorId: session.user.id,
            deviceId: "purchase-order", idempotencyKey: `po-receipt:${receipt.id}:${line.id}`,
            payloadHash, type: "RECEIPT", quantityDelta: input.quantity, quantityAfter: after,
            reason: `Réception de la commande ${order.orderNumber}`, reference: `PO:${order.orderNumber}`, version }
        });
        await tx.inventoryChange.create({
          data: { commerceId: session.commerce.id, productId: product.id, serverVersion: version,
            data: { productId: product.id, productName: product.name, sku: product.sku, unit: product.unit,
              quantity: balance.quantity.toFixed(3), version, updatedAt: balance.updatedAt.toISOString(),
              minimumStock: product.minimumStock.toFixed(3), lowStock: balance.quantity.lte(product.minimumStock) } }
        });
      }

      const receivedTotals = order.lines.map(line => {
        const receivedNow = lines.find(item => item.lineId === line.id)?.quantity ?? new Prisma.Decimal(0);
        return line.receivedQuantity.plus(receivedNow);
      });
      const fullyReceived = receivedTotals.every((received, index) => received.gte(order.lines[index]!.orderedQuantity));
      const updatedOrder = await tx.purchaseOrder.update({
        where: { commerceId_id: { commerceId: session.commerce.id, id: order.id } },
        data: { status: fullyReceived ? "RECEIVED" : "PARTIALLY_RECEIVED", receivedAt: fullyReceived ? new Date() : null }
      });
      await tx.auditLog.create({
        data: { commerceId: session.commerce.id, actorId: session.user.id, action: "inventory.purchase_order.receive",
          entityType: "purchase_order", entityId: order.id,
          metadata: { orderNumber: order.orderNumber, receiptId: receipt.id, lineCount: lines.length,
            quantities: lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.toFixed(3) })), status: updatedOrder.status } }
      });
      return { duplicate: false, receiptId: receipt.id, createdAt: receipt.createdAt.toISOString(), status: updatedOrder.status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ receipt: result }, { status: result.duplicate ? 200 : 201, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "IDEMPOTENCY_CONFLICT") return NextResponse.json({ error: "Cette clé d’idempotence a déjà été utilisée avec un contenu différent." }, { status: 409, headers });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "Cette réception existe déjà." }, { status: 409, headers });
    return NextResponse.json({ error: message || "Réception impossible." }, { status: 400, headers });
  }
}
