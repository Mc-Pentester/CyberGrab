import "server-only";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/server/prisma";
import { receivePurchaseOrder, PurchaseReceiptError } from "../../src/inventory/purchase-receipts";

const commerceIds: string[] = [];
const userIds: string[] = [];
async function setup(label: string) {
  const suffix = randomUUID();
  const commerce = await prisma.commerce.create({ data: { name: label, slug: "purchase-" + suffix } });
  commerceIds.push(commerce.id);
  const user = await prisma.user.create({ data: {
    email: suffix + "@purchase.test", displayName: "Test approvisionnement", passwordHash: "not-used"
  } });
  userIds.push(user.id);
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: user.id, role: "OWNER" } });
  const product = await prisma.product.create({ data: {
    commerceId: commerce.id, name: "Farine", sku: "FAR-" + suffix.slice(0, 8),
    unit: "kg", price: "10.00", currencyCode: "HTG", trackInventory: true
  } });
  const supplier = await prisma.supplier.create({ data: { id: randomUUID(), commerceId: commerce.id, name: "Fournisseur " + suffix.slice(0, 8) } });
  const order = await prisma.purchaseOrder.create({ data: {
    id: randomUUID(), commerceId: commerce.id, supplierId: supplier.id, orderNumber: "BC-" + suffix.slice(0, 8),
    status: "ORDERED", currencyCode: "HTG", orderedAt: new Date(), createdBy: user.id,
    lines: { create: { id: randomUUID(), productId: product.id, orderedQuantity: "10.000", unitCost: "125.5000" } }
  }, include: { lines: true } });
  return {
    actor: { userId: user.id, commerceId: commerce.id, membershipId: membership.id },
    commerceId: commerce.id, productId: product.id, orderId: order.id, lineId: order.lines[0]!.id
  };
}
const line = (lineId: string, quantity: string) => ({ lineId, quantity: new Prisma.Decimal(quantity) });
after(async () => {
  if (commerceIds.length) {
    await prisma.inventoryMovement.deleteMany({ where: { commerceId: { in: commerceIds } } });
    await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test("réception partielle puis complète met à jour le statut, le stock et l’historique des coûts", async () => {
  const data = await setup("Réception partielle et complète");
  const partial = await receivePurchaseOrder(data.actor, data.orderId, "partial-0001", [line(data.lineId, "4")]);
  assert.equal(partial.status, "PARTIALLY_RECEIVED");
  let order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: data.orderId }, include: { lines: true } });
  assert.equal(order.lines[0]!.receivedQuantity.toFixed(3), "4.000");
  assert.equal(order.receivedAt, null);
  let balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: data.commerceId, productId: data.productId } } });
  assert.equal(balance.quantity.toFixed(3), "4.000");
  const complete = await receivePurchaseOrder(data.actor, data.orderId, "complete-0001", [line(data.lineId, "6")]);
  assert.equal(complete.status, "RECEIVED");
  order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: data.orderId }, include: { lines: true } });
  assert.equal(order.lines[0]!.receivedQuantity.toFixed(3), "10.000");
  assert.ok(order.receivedAt instanceof Date);
  balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: data.commerceId, productId: data.productId } } });
  assert.equal(balance.quantity.toFixed(3), "10.000");
  const receipts = await prisma.purchaseOrderReceipt.findMany({ where: { commerceId: data.commerceId }, include: { lines: true } });
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0]!.lines[0]!.unitCost.toFixed(4), "125.5000");
  assert.equal(await prisma.inventoryMovement.count({ where: { commerceId: data.commerceId, type: "RECEIPT" } }), 2);
});

test("une répétition idempotente ne double pas le stock et une clé réutilisée avec un autre contenu est refusée", async () => {
  const data = await setup("Idempotence réception");
  const first = await receivePurchaseOrder(data.actor, data.orderId, "retry-key-001", [line(data.lineId, "3")]);
  const replay = await receivePurchaseOrder(data.actor, data.orderId, "retry-key-001", [line(data.lineId, "3.000")]);
  assert.equal(first.receiptId, replay.receiptId);
  assert.equal(replay.duplicate, true);
  await assert.rejects(receivePurchaseOrder(data.actor, data.orderId, "retry-key-001", [line(data.lineId, "4")]),
    (error: unknown) => error instanceof PurchaseReceiptError && error.code === "CONFLICT");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: data.commerceId, productId: data.productId } } });
  assert.equal(balance.quantity.toFixed(3), "3.000");
  assert.equal(await prisma.purchaseOrderReceipt.count({ where: { commerceId: data.commerceId } }), 1);
});

test("un dépassement de quantité annule toute la transaction sans entrée de stock", async () => {
  const data = await setup("Dépassement réception");
  await assert.rejects(receivePurchaseOrder(data.actor, data.orderId, "over-receipt-01", [line(data.lineId, "11")]),
    /dépasse la quantité/);
  assert.equal(await prisma.purchaseOrderReceipt.count({ where: { commerceId: data.commerceId } }), 0);
  assert.equal(await prisma.inventoryMovement.count({ where: { commerceId: data.commerceId } }), 0);
  assert.equal(await prisma.inventoryBalance.count({ where: { commerceId: data.commerceId } }), 0);
  const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: data.orderId }, include: { lines: true } });
  assert.equal(order.lines[0]!.receivedQuantity.toFixed(3), "0.000");
});

test("une commande d’un autre commerce reste inaccessible", async () => {
  const first = await setup("Commerce réception A");
  const second = await setup("Commerce réception B");
  await assert.rejects(receivePurchaseOrder(first.actor, second.orderId, "tenant-check-01", [line(second.lineId, "2")]),
    (error: unknown) => error instanceof PurchaseReceiptError && error.code === "NOT_FOUND");
  assert.equal(await prisma.purchaseOrderReceipt.count({ where: { commerceId: second.commerceId } }), 0);
  assert.equal(await prisma.inventoryBalance.count({ where: { commerceId: second.commerceId } }), 0);
});

test("deux réceptions concurrentes ne peuvent pas dépasser la quantité commandée", async () => {
  const data = await setup("Concurrence réception");
  const results = await Promise.allSettled([
    receivePurchaseOrder(data.actor, data.orderId, "parallel-key-001", [line(data.lineId, "6")]),
    receivePurchaseOrder(data.actor, data.orderId, "parallel-key-002", [line(data.lineId, "6")])
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: data.orderId }, include: { lines: true } });
  assert.equal(order.lines[0]!.receivedQuantity.toFixed(3), "6.000");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: data.commerceId, productId: data.productId } } });
  assert.equal(balance.quantity.toFixed(3), "6.000");
  assert.equal(await prisma.purchaseOrderReceipt.count({ where: { commerceId: data.commerceId } }), 1);
});

test("une adhésion désactivée ne peut pas réceptionner une commande", async () => {
  const data = await setup("Adhésion réception désactivée");
  await prisma.membership.update({ where: { id: data.actor.membershipId }, data: { active: false } });
  await assert.rejects(receivePurchaseOrder(data.actor, data.orderId, "inactive-user-01", [line(data.lineId, "1")]),
    (error: unknown) => error instanceof PurchaseReceiptError && error.code === "FORBIDDEN");
  assert.equal(await prisma.purchaseOrderReceipt.count({ where: { commerceId: data.commerceId } }), 0);
  assert.equal(await prisma.inventoryBalance.count({ where: { commerceId: data.commerceId } }), 0);
});
