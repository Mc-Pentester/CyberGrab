import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { hasPermission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type PurchaseReceiptActor = { userId: string; commerceId: string; membershipId: string };
export type PurchaseReceiptLineInput = { lineId: string; quantity: Prisma.Decimal };
export class PurchaseReceiptError extends Error {
  constructor(message: string, public readonly code: "INVALID" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" = "INVALID") {
    super(message);
    this.name = "PurchaseReceiptError";
  }
}
function hashPayload(orderId: string, lines: PurchaseReceiptLineInput[]) {
  return createHash("sha256").update(JSON.stringify({
    orderId,
    lines: lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.toFixed(3) }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId))
  })).digest("hex");
}
export async function receivePurchaseOrder(
  actor: PurchaseReceiptActor,
  orderId: string,
  idempotencyKey: string,
  lines: PurchaseReceiptLineInput[],
) {
  if (!orderId || orderId.length > 128 || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey) ||
      lines.length < 1 || lines.length > 100 || new Set(lines.map(line => line.lineId)).size !== lines.length ||
      lines.some(line => !line.lineId || !line.quantity.isPositive() || line.quantity.decimalPlaces() > 3)) {
    throw new PurchaseReceiptError("Données de réception invalides.");
  }
  const payloadHash = hashPayload(orderId, lines);
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', actor.commerceId);
      const membership = await tx.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId, active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
      if (!membership || !hasPermission(membership.role, "inventory.adjust")) throw new PurchaseReceiptError("Permission insuffisante.", "FORBIDDEN");
      const previous = await tx.purchaseOrderReceipt.findFirst({
        where: { commerceId: actor.commerceId, idempotencyKey },
      });
      if (previous) {
        if (previous.payloadHash !== payloadHash) throw new PurchaseReceiptError(
          "Cette clé d’idempotence a déjà été utilisée avec un contenu différent.", "CONFLICT");
        return { duplicate: true, receiptId: previous.id, createdAt: previous.createdAt.toISOString(), status: "duplicate" as const };
      }
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, commerceId: actor.commerceId },
        include: { lines: { include: { product: { select: {
          id: true, name: true, sku: true, unit: true, minimumStock: true, status: true, kind: true, trackInventory: true, deletedAt: true
        } } } } }
      });
      if (!order) throw new PurchaseReceiptError("Commande d’approvisionnement introuvable.", "NOT_FOUND");
      if (order.status !== "ORDERED" && order.status !== "PARTIALLY_RECEIVED") {
        throw new PurchaseReceiptError("Cette commande ne peut plus être réceptionnée.");
      }
      const orderLines = new Map(order.lines.map(line => [line.id, line]));
      if (lines.some(line => !orderLines.has(line.lineId))) throw new PurchaseReceiptError("Une ligne ne correspond pas à cette commande.");
      const receipt = await tx.purchaseOrderReceipt.create({ data: {
        id: randomUUID(), commerceId: actor.commerceId, purchaseOrderId: order.id, idempotencyKey, payloadHash, receivedBy: actor.userId
      } });
      for (const input of lines) {
        const line = orderLines.get(input.lineId)!;
        const remaining = line.orderedQuantity.minus(line.receivedQuantity);
        if (!input.quantity.lte(remaining)) throw new PurchaseReceiptError("La quantité reçue dépasse la quantité encore attendue.");
        const product = line.product;
        if (product.deletedAt || product.status !== "ACTIVE" || product.kind !== "GOODS" || !product.trackInventory) {
          throw new PurchaseReceiptError("Un article de la commande n’est plus suivi en stock.");
        }
        const current = await tx.inventoryBalance.findUnique({
          where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } }
        });
        const after = (current?.quantity ?? new Prisma.Decimal(0)).plus(input.quantity);
        const version = (current?.version ?? 0) + 1;
        const balance = await tx.inventoryBalance.upsert({
          where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } },
          create: { commerceId: actor.commerceId, productId: product.id, quantity: after, version },
          update: { quantity: after, version }
        });
        await tx.purchaseOrderReceiptLine.create({ data: {
          id: randomUUID(), commerceId: actor.commerceId, receiptId: receipt.id,
          purchaseOrderLineId: line.id, productId: product.id, quantity: input.quantity, unitCost: line.unitCost
        } });
        await tx.purchaseOrderLine.update({
          where: { commerceId_id: { commerceId: actor.commerceId, id: line.id } },
          data: { receivedQuantity: { increment: input.quantity } }
        });
        await tx.inventoryMovement.create({ data: {
          id: randomUUID(), commerceId: actor.commerceId, productId: product.id, actorId: actor.userId,
          deviceId: "purchase-order", idempotencyKey: `po-receipt:${receipt.id}:${line.id}`,
          payloadHash, type: "RECEIPT", quantityDelta: input.quantity, quantityAfter: after,
          reason: `Réception de la commande ${order.orderNumber}`, reference: `PO:${order.orderNumber}`, version
        } });
        await tx.inventoryChange.create({ data: {
          commerceId: actor.commerceId, productId: product.id, serverVersion: version,
          data: { productId: product.id, productName: product.name, sku: product.sku, unit: product.unit,
            quantity: balance.quantity.toFixed(3), version, updatedAt: balance.updatedAt.toISOString(),
            minimumStock: product.minimumStock.toFixed(3), lowStock: balance.quantity.lte(product.minimumStock) }
        } });
      }
      const receivedTotals = order.lines.map(line =>
        line.receivedQuantity.plus(lines.find(item => item.lineId === line.id)?.quantity ?? new Prisma.Decimal(0)));
      const fullyReceived = receivedTotals.every((received, index) => received.gte(order.lines[index]!.orderedQuantity));
      const updatedOrder = await tx.purchaseOrder.update({
        where: { commerceId_id: { commerceId: actor.commerceId, id: order.id } },
        data: { status: fullyReceived ? "RECEIVED" : "PARTIALLY_RECEIVED", receivedAt: fullyReceived ? new Date() : null }
      });
      await tx.auditLog.create({ data: {
        commerceId: actor.commerceId, actorId: actor.userId, action: "inventory.purchase_order.receive",
        entityType: "purchase_order", entityId: order.id,
        metadata: { orderNumber: order.orderNumber, receiptId: receipt.id, lineCount: lines.length,
          quantities: lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.toFixed(3) })), status: updatedOrder.status }
      } });
      return { duplicate: false, receiptId: receipt.id, createdAt: receipt.createdAt.toISOString(), status: updatedOrder.status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof PurchaseReceiptError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new PurchaseReceiptError("Cette réception existe déjà.", "CONFLICT");
    }
    throw error;
  }
}
