import "server-only";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { applyOrderMutation, listCommerceOrders, pullCommerceOrderChanges, OrderError } from "../../src/orders/orders";
import type { SyncMutation } from "../../src/sync/protocol";
import { prisma } from "../../src/server/prisma";

process.env.SYNC_CURSOR_SECRET = "orders-test-secret-with-at-least-32-bytes";
const commerceIds: string[] = [];
const userIds: string[] = [];
async function setup() {
  const suffix = randomUUID();
  const commerce = await prisma.commerce.create({ data: { name: "Commandes " + suffix.slice(0, 8), slug: "orders-" + suffix } });
  commerceIds.push(commerce.id);
  const user = await prisma.user.create({ data: { email: suffix + "@orders.test", displayName: "Test commandes", passwordHash: "not-used" } });
  const kitchenUser = await prisma.user.create({ data: { email: suffix + "-kitchen@orders.test", displayName: "Personnel cuisine", passwordHash: "not-used" } });
  userIds.push(user.id, kitchenUser.id);
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: user.id, role: "OWNER" } });
  const kitchenMembership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: kitchenUser.id, role: "STAFF" } });
  const product = await prisma.product.create({ data: { commerceId: commerce.id, name: "Café", sku: "CAF-" + suffix.slice(0, 6), unit: "sac",
    price: "12.50", currencyCode: "HTG", trackInventory: true } });
  return {
    actor: { userId: user.id, commerceId: commerce.id, membershipId: membership.id },
    kitchenActor: { userId: kitchenUser.id, commerceId: commerce.id, membershipId: kitchenMembership.id },
    product,
  };
}
after(async () => {
  if (commerceIds.length) await prisma.cashTransaction.deleteMany({ where: { commerceId: { in: commerceIds } } });
  if (commerceIds.length) await prisma.inventoryMovement.deleteMany({ where: { commerceId: { in: commerceIds } } });
  if (commerceIds.length) await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});
function createMutation(id: string, productId: string, key = randomUUID()): SyncMutation {
  return { idempotencyKey: key, entity: "order", entityId: id, operation: "create", baseVersion: 0, localVersion: 1,
    payload: { customerId: null, fulfillmentType: "COUNTER", note: "Commande de test",
      lines: [{ productId, quantity: "2" }] } };
}

test("enregistre les coordonnées de livraison et ajoute les frais au total", async () => {
  const { actor, product } = await setup();
  const mutation = createMutation(randomUUID(), product.id);
  mutation.payload = {
    customerId: null, fulfillmentType: "DELIVERY", note: null,
    fulfillmentContactName: "Client test", fulfillmentPhone: "+509 3700 0000",
    deliveryAddress: "Rue des Lilas, Pétion-Ville", deliveryInstructions: "Appeler à l’arrivée",
    deliveryFee: "150.00", lines: [{ productId: product.id, quantity: "2" }],
  };
  const result = await applyOrderMutation(actor, "device-delivery", mutation);
  assert.equal(result.status, "applied");
  const orders = await listCommerceOrders(actor);
  assert.equal(orders[0]?.fulfillmentType, "DELIVERY");
  assert.equal(orders[0]?.fulfillmentPhone, "+509 3700 0000");
  assert.equal(orders[0]?.deliveryAddress, "Rue des Lilas, Pétion-Ville");
  assert.equal(orders[0]?.deliveryFee, "150.00");
  assert.equal(orders[0]?.total, "175.00");
});

test("refuse une livraison sans adresse ni téléphone", async () => {
  const { actor, product } = await setup();
  const mutation = createMutation(randomUUID(), product.id);
  mutation.payload = { customerId: null, fulfillmentType: "DELIVERY", note: null,
    deliveryFee: "0", lines: [{ productId: product.id, quantity: "1" }] };
  await assert.rejects(applyOrderMutation(actor, "device-delivery", mutation),
    (error: unknown) => error instanceof OrderError);
});

test("accepte une heure de retrait passée après une synchronisation hors ligne différée", async () => {
  const { actor, product } = await setup();
  const mutation = createMutation(randomUUID(), product.id);
  mutation.payload = {
    customerId: null, fulfillmentType: "PICKUP", note: null,
    fulfillmentPhone: "+509 3700 0000", pickupAt: "2020-01-01T12:00:00.000Z",
    deliveryFee: "0", lines: [{ productId: product.id, quantity: "1" }],
  };
  const result = await applyOrderMutation(actor, "device-pickup-offline", mutation);
  assert.equal(result.status, "applied");
  const orders = await listCommerceOrders(actor);
  assert.equal(orders[0]?.pickupAt, "2020-01-01T12:00:00.000Z");
});

test("suit le cycle complet d’un retrait et déduit le stock à la remise", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "10.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  create.payload = { customerId: null, fulfillmentType: "PICKUP", note: null,
    fulfillmentPhone: "+509 3700 0000", deliveryFee: "0", lines: [{ productId: product.id, quantity: "2" }] };
  await applyOrderMutation(actor, "device-pickup", create);
  const advance = (baseVersion: number, status: string): SyncMutation => ({
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion,
    localVersion: baseVersion + 1, payload: { status },
  });
  await applyOrderMutation(actor, "device-pickup", advance(1, "CONFIRMED"));
  await applyOrderMutation(actor, "device-pickup", { ...advance(2, "CONFIRMED"), payload: { payment: { amount: "25.00", method: "CASH" } } });
  await applyOrderMutation(actor, "device-pickup", advance(3, "IN_PREPARATION"));
  await applyOrderMutation(actor, "device-pickup", advance(4, "READY_FOR_PICKUP"));
  const pickedUp = await applyOrderMutation(actor, "device-pickup", advance(5, "PICKED_UP"));
  assert.equal(pickedUp.status, "applied");
  const order = await prisma.order.findUniqueOrThrow({ where: { id: create.entityId } });
  assert.equal(order.status, "PICKED_UP");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } },
  });
  assert.equal(balance.quantity.toFixed(3), "8.000");
});

test("suit le cycle complet d’une livraison et refuse les statuts d’un autre mode", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "10.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  create.payload = { customerId: null, fulfillmentType: "DELIVERY", note: null,
    fulfillmentPhone: "+509 3700 0000", deliveryAddress: "Rue des Lilas", deliveryFee: "50",
    lines: [{ productId: product.id, quantity: "2" }] };
  await applyOrderMutation(actor, "device-delivery", create);
  const advance = (baseVersion: number, status: string): SyncMutation => ({
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion,
    localVersion: baseVersion + 1, payload: { status },
  });
  await applyOrderMutation(actor, "device-delivery", advance(1, "CONFIRMED"));
  await assert.rejects(applyOrderMutation(actor, "device-delivery", advance(2, "READY_FOR_PICKUP")),
    (error: unknown) => error instanceof OrderError);
  await applyOrderMutation(actor, "device-delivery", { ...advance(2, "CONFIRMED"), payload: { payment: { amount: "75.00", method: "CASH" } } });
  await applyOrderMutation(actor, "device-delivery", advance(3, "IN_PREPARATION"));
  await applyOrderMutation(actor, "device-delivery", advance(4, "READY_FOR_DELIVERY"));
  await applyOrderMutation(actor, "device-delivery", advance(5, "OUT_FOR_DELIVERY"));
  const delivered = await applyOrderMutation(actor, "device-delivery", advance(6, "DELIVERED"));
  assert.equal(delivered.status, "applied");
  const order = await prisma.order.findUniqueOrThrow({ where: { id: create.entityId } });
  assert.equal(order.status, "DELIVERED");
  assert.equal(order.total.toFixed(2), "75.00");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({
    where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } },
  });
  assert.equal(balance.quantity.toFixed(3), "8.000");
});

test("accepte les paiements partiels, bloque la clôture impayée et clôture après règlement", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "10.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-pay", create);
  const update = (version: number, payload: Record<string, unknown>): SyncMutation => ({
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: version,
    localVersion: version + 1, payload: payload as SyncMutation["payload"],
  });
  await applyOrderMutation(actor, "device-pay", update(1, { status: "CONFIRMED" }));
  const partial = await applyOrderMutation(actor, "device-pay", update(2, { payment: { amount: "10.00", method: "CASH" } }));
  assert.equal(partial.status, "applied");
  await assert.rejects(applyOrderMutation(actor, "device-pay", update(3, { status: "COMPLETED" })));
  await applyOrderMutation(actor, "device-pay", update(3, { payment: { amount: "15.00", method: "MOBILE_MONEY", reference: "TX-001" } }));
  const closed = await applyOrderMutation(actor, "device-pay", update(4, { status: "COMPLETED" }));
  assert.equal(closed.status, "applied");
  const payments = await prisma.payment.findMany({ where: { commerceId: actor.commerceId, orderId: create.entityId } });
  assert.equal(payments.length, 2);
  assert.equal(payments.reduce((sum, p) => sum + Number(p.amount), 0), 25);
});

test("empêche les paiements excessifs et limite les remboursements au montant encaissé", async () => {
  const { actor, product } = await setup();
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-refund", create);
  const update = (version: number, payload: Record<string, unknown>): SyncMutation => ({
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: version,
    localVersion: version + 1, payload: payload as SyncMutation["payload"],
  });
  await assert.rejects(applyOrderMutation(actor, "device-refund", update(1, { payment: { amount: "30", method: "CASH" } })));
  await applyOrderMutation(actor, "device-refund", update(1, { payment: { amount: "10", method: "CASH" } }));
  const payment = await prisma.payment.findFirstOrThrow({ where: { commerceId: actor.commerceId, orderId: create.entityId } });
  const refund = await applyOrderMutation(actor, "device-refund", update(2, { refund: { paymentId: payment.id, amount: "5", reason: "Correction" } }));
  assert.equal(refund.status, "applied");
  await assert.rejects(applyOrderMutation(actor, "device-refund", update(3, { refund: { paymentId: payment.id, amount: "6", reason: "Trop remboursé" } })));
  await applyOrderMutation(actor, "device-refund", update(3, { status: "CANCELLED" }));
  const afterCancellation = await applyOrderMutation(actor, "device-refund", update(4, {
    refund: { paymentId: payment.id, amount: "5", reason: "Remboursement après annulation" },
  }));
  assert.equal(afterCancellation.status, "applied");
  const refunds = await prisma.paymentRefund.findMany({ where: { commerceId: actor.commerceId, paymentId: payment.id } });
  assert.equal(refunds.reduce((sum, item) => sum + Number(item.amount), 0), 10);
});

test("rapproche automatiquement les encaissements et remboursements sur le compte unique de la devise", async () => {
  const { actor, product } = await setup();
  const account = await prisma.cashAccount.create({ data: { id: randomUUID(), commerceId: actor.commerceId, name: "Caisse unique", currencyCode: "HTG", openingBalance: "100" } });
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-cash-reconcile", create);
  const update = (version: number, payload: Record<string, unknown>): SyncMutation => ({
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: version, localVersion: version + 1,
    payload: payload as SyncMutation["payload"],
  });
  await applyOrderMutation(actor, "device-cash-reconcile", update(1, { payment: { amount: "10.00", method: "CASH" } }));
  const payment = await prisma.payment.findFirstOrThrow({ where: { commerceId: actor.commerceId, orderId: create.entityId } });
  assert.equal(payment.cashAccountId, account.id);
  await applyOrderMutation(actor, "device-cash-reconcile", update(2, { refund: { paymentId: payment.id, amount: "4.00", reason: "Test remboursement" } }));
  const transactions = await prisma.cashTransaction.findMany({ where: { commerceId: actor.commerceId } });
  assert.equal(transactions.length, 2);
  assert.equal(transactions.find(row => row.type === "INCOME")?.amount.toFixed(2), "10.00");
  assert.equal(transactions.find(row => row.type === "EXPENSE")?.amount.toFixed(2), "4.00");
  const balance = account.openingBalance.add(transactions.find(row => row.type === "INCOME")!.amount).sub(transactions.find(row => row.type === "EXPENSE")!.amount);
  assert.equal(balance.toFixed(2), "106.00");
});
test("crée une commande à partir des prix serveur et déduplique le rejeu", async () => {
  const { actor, product } = await setup();
  const mutation = createMutation(randomUUID(), product.id);
  const first = await applyOrderMutation(actor, "device-one", mutation);
  assert.equal(first.status, "applied");
  assert.equal(first.serverVersion, 1);
  const replay = await applyOrderMutation(actor, "device-one", mutation);
  assert.equal(replay.status, "duplicate");
  const orders = await listCommerceOrders(actor);
  assert.equal(orders.length, 1);
  assert.equal(orders[0]?.total, "25.00");
  assert.equal(orders[0]?.lines[0]?.unitPrice, "12.50");
});

test("applique les transitions autorisées et publie chaque version au pull", async () => {
  const { actor, product } = await setup();
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-one", create);
  const confirm: SyncMutation = { ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2,
    payload: { status: "CONFIRMED" } };
  const confirmed = await applyOrderMutation(actor, "device-one", confirm);
  assert.equal(confirmed.serverVersion, 2);
  const invalid: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), baseVersion: 2, localVersion: 3,
    payload: { status: "DRAFT" } };
  await assert.rejects(applyOrderMutation(actor, "device-one", invalid), (error: unknown) => error instanceof OrderError);
  const pulled = await pullCommerceOrderChanges(actor, null, 20);
  assert.deepEqual(pulled.changes.map((change) => change.serverVersion), [1, 2]);
  assert.equal(pulled.changes[1]?.entity, "order");
});


test("STAFF peut faire avancer la cuisine sans recevoir les droits de modification des commandes", async () => {
  const { actor, kitchenActor, product } = await setup();
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-owner", create);
  const confirm: SyncMutation = {
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2,
    payload: { status: "CONFIRMED" },
  };
  await applyOrderMutation(actor, "device-owner", confirm);

  const order = await prisma.order.findFirstOrThrow({ where: { id: create.entityId }, include: { lines: true } });
  const line = order.lines[0]!;
  const kitchenUpdate: SyncMutation = {
    ...confirm, idempotencyKey: randomUUID(), baseVersion: 2, localVersion: 3,
    payload: { kitchenLineId: line.id, kitchenStatus: "ACCEPTED" },
  };
  const result = await applyOrderMutation(kitchenActor, "device-kitchen", kitchenUpdate);
  assert.equal(result.status, "applied");
  assert.equal(result.serverVersion, 3);

  const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true } });
  assert.equal(updated.status, "CONFIRMED");
  assert.equal(updated.version, 3);
  assert.equal(updated.lines[0]?.kitchenStatus, "ACCEPTED");
  assert.equal(updated.lines[0]?.kitchenVersion, 2);

  const replay = await applyOrderMutation(kitchenActor, "device-kitchen", kitchenUpdate);
  assert.equal(replay.status, "duplicate");

  const forbiddenOrderUpdate: SyncMutation = {
    ...kitchenUpdate, idempotencyKey: randomUUID(), baseVersion: 3, localVersion: 4,
    payload: { status: "IN_PREPARATION" },
  };
  await assert.rejects(
    applyOrderMutation(kitchenActor, "device-kitchen", forbiddenOrderUpdate),
    (error: unknown) => error instanceof OrderError && error.code === "FORBIDDEN",
  );
});


test("deux appareils concurrents ne peuvent pas faire avancer deux fois le même article", async () => {
  const { actor, kitchenActor, product } = await setup();
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-owner", create);
  await applyOrderMutation(actor, "device-owner", {
    ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2,
    payload: { status: "CONFIRMED" },
  });
  const order = await prisma.order.findFirstOrThrow({ where: { id: create.entityId }, include: { lines: true } });
  const line = order.lines[0]!;
  const mutation = (key: string): SyncMutation => ({
    idempotencyKey: key, entity: "order", entityId: order.id, operation: "update",
    baseVersion: 2, localVersion: 3, payload: { kitchenLineId: line.id, kitchenStatus: "ACCEPTED" },
  });

  const results = await Promise.all([
    applyOrderMutation(kitchenActor, "device-kitchen-one", mutation(randomUUID())),
    applyOrderMutation(kitchenActor, "device-kitchen-two", mutation(randomUUID())),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["applied", "conflict"]);
  const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true } });
  assert.equal(updated.version, 3);
  assert.equal(updated.lines[0]?.kitchenStatus, "ACCEPTED");
  assert.equal(updated.lines[0]?.kitchenVersion, 2);
});

test("refuse une commande utilisant un produit d’un autre commerce", async () => {
  const first = await setup();
  const second = await setup();
  const mutation = createMutation(randomUUID(), second.product.id);
  await assert.rejects(applyOrderMutation(first.actor, "device-one", mutation), (error: unknown) => error instanceof OrderError);
});


test("déduit le stock une seule fois lorsque la commande est finalisée", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "5.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-one", create);
  const confirm: SyncMutation = { ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2, payload: { status: "CONFIRMED" } };
  await applyOrderMutation(actor, "device-one", confirm);
  const payment: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), operation: "update", baseVersion: 2, localVersion: 3, payload: { payment: { amount: "25", method: "CASH" } } };
  await applyOrderMutation(actor, "device-one", payment);
  const complete: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), baseVersion: 3, localVersion: 4, payload: { status: "COMPLETED" } };
  const result = await applyOrderMutation(actor, "device-one", complete);
  assert.equal(result.status, "applied");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } } });
  assert.equal(balance.quantity.toFixed(3), "3.000");
  assert.equal(await prisma.inventoryMovement.count({ where: { commerceId: actor.commerceId, reference: (await prisma.order.findFirstOrThrow({ where: { commerceId: actor.commerceId } })).orderNumber } }), 1);
  const replay = await applyOrderMutation(actor, "device-one", complete);
  assert.equal(replay.status, "duplicate");
  const afterReplay = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } } });
  assert.equal(afterReplay.quantity.toFixed(3), "3.000");
});

test("refuse la finalisation si le stock est insuffisant sans modifier la commande ni le stock", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "1.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-one", create);
  const confirm: SyncMutation = { ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2, payload: { status: "CONFIRMED" } };
  await applyOrderMutation(actor, "device-one", confirm);
  const payment: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), operation: "update", baseVersion: 2, localVersion: 3,
    payload: { payment: { amount: "25.00", method: "CASH" } } };
  await applyOrderMutation(actor, "device-one", payment);
  const complete: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), operation: "update", baseVersion: 3, localVersion: 4, payload: { status: "COMPLETED" } };
  await assert.rejects(applyOrderMutation(actor, "device-one", complete), (error: unknown) =>
    error instanceof OrderError && error.code === "DEPENDENCY_MISSING");
  const order = await prisma.order.findFirstOrThrow({ where: { commerceId: actor.commerceId } });
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } } });
  assert.equal(order.status, "CONFIRMED");
  assert.equal(balance.quantity.toFixed(3), "1.000");
  assert.equal(await prisma.inventoryMovement.count({ where: { commerceId: actor.commerceId } }), 0);
});


test("déduit encore le stock si le produit a été archivé après la création de la commande", async () => {
  const { actor, product } = await setup();
  await prisma.inventoryBalance.create({ data: { commerceId: actor.commerceId, productId: product.id, quantity: "5.000", version: 1 } });
  const create = createMutation(randomUUID(), product.id);
  await applyOrderMutation(actor, "device-one", create);
  await prisma.product.update({ where: { id: product.id }, data: { status: "ARCHIVED", deletedAt: new Date() } });
  const confirm: SyncMutation = { ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2, payload: { status: "CONFIRMED" } };
  await applyOrderMutation(actor, "device-one", confirm);
  const payment: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), operation: "update", baseVersion: 2, localVersion: 3, payload: { payment: { amount: "25", method: "CASH" } } };
  await applyOrderMutation(actor, "device-one", payment);
  const complete: SyncMutation = { ...confirm, idempotencyKey: randomUUID(), operation: "update", baseVersion: 3, localVersion: 4, payload: { status: "COMPLETED" } };
  const result = await applyOrderMutation(actor, "device-one", complete);
  assert.equal(result.status, "applied");
  const balance = await prisma.inventoryBalance.findUniqueOrThrow({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } } });
  assert.equal(balance.quantity.toFixed(3), "3.000");
});
