import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma, OrderFulfillmentType, OrderStatus } from "@prisma/client";
import type { SyncMutation } from "../sync/protocol";
import type { JsonValue } from "../offline/types";
import { hasPermission, type Permission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type OrderActor = { userId: string; commerceId: string; membershipId: string };
export class OrderError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" | "CONFLICT" | "NOT_FOUND" | "CONFIGURATION" | "DEPENDENCY_MISSING" = "INVALID") {
    super(message); this.name = "OrderError";
  }
}

type OrderLineInput = { productId: string; quantity: string };
type OrderInput = { customerId: string | null; fulfillmentType: OrderFulfillmentType; note: string | null; lines: OrderLineInput[] };
const fulfillmentTypes = new Set(Object.values(OrderFulfillmentType));
const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  DRAFT: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_PREPARATION", "READY", "COMPLETED", "CANCELLED"],
  IN_PREPARATION: ["READY", "CANCELLED"],
  READY: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

function parseInput(payload: JsonValue): OrderInput {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new OrderError("Contenu de commande invalide.");
  const value = payload as Record<string, JsonValue>;
  const customerId = value.customerId === null || value.customerId === undefined || value.customerId === "" ? null :
    typeof value.customerId === "string" && value.customerId.length <= 128 ? value.customerId : undefined;
  const fulfillmentType = value.fulfillmentType ?? "COUNTER";
  const note = value.note === null || value.note === undefined || value.note === "" ? null :
    typeof value.note === "string" ? value.note.trim() : undefined;
  if (customerId === undefined || !fulfillmentTypes.has(fulfillmentType as OrderFulfillmentType) ||
      note === undefined || (note?.length ?? 0) > 1000 || !Array.isArray(value.lines) ||
      value.lines.length < 1 || value.lines.length > 100) throw new OrderError("Les informations de commande sont invalides.");
  const seen = new Set<string>();
  const lines = value.lines.map((candidate): OrderLineInput => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new OrderError("Ligne de commande invalide.");
    const line = candidate as Record<string, JsonValue>;
    const productId = typeof line.productId === "string" ? line.productId.trim() : "";
    const quantity = typeof line.quantity === "string" ? line.quantity : typeof line.quantity === "number" ? String(line.quantity) : "";
    if (!productId || productId.length > 128 || seen.has(productId) || !/^\d{1,11}(?:\.\d{1,3})?$/.test(quantity) || new Prisma.Decimal(quantity).lte(0)) {
      throw new OrderError("Chaque produit doit être unique et avoir une quantité positive valide.");
    }
    seen.add(productId);
    return { productId, quantity };
  });
  return { customerId, fulfillmentType: fulfillmentType as OrderFulfillmentType, note, lines };
}

function cursorSecret(): Buffer {
  const secret = process.env.SYNC_CURSOR_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new OrderError("SYNC_CURSOR_SECRET doit contenir au moins 32 octets.", "CONFIGURATION");
  return Buffer.from(secret, "utf8");
}
function makeCursor(commerceId: string, sequence: bigint): string {
  const value = sequence.toString();
  return value + "." + createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest("base64url");
}
function readCursor(commerceId: string, cursor: string | null): bigint {
  if (cursor === null) return BigInt(0);
  const [value, signature, extra] = cursor.split(".");
  if (extra !== undefined || !/^\d{1,20}$/.test(value ?? "") || !signature || cursor.length > 256) throw new OrderError("Curseur de synchronisation invalide.");
  const expected = createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new OrderError("Curseur de synchronisation invalide.");
  return BigInt(value);
}

async function authorize(tx: Prisma.TransactionClient, actor: OrderActor, permission: Permission) {
  const membership = await tx.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, permission)) throw new OrderError("Permission insuffisante.", "FORBIDDEN");
}
function snapshot(order: {
  id: string; orderNumber: string; customerId: string | null; status: OrderStatus; fulfillmentType: OrderFulfillmentType;
  note: string | null; currencyCode: string; subtotal: Prisma.Decimal; total: Prisma.Decimal; version: number; createdAt: Date; updatedAt: Date;
  lines: Array<{ id: string; productId: string | null; productName: string; sku: string | null; quantity: Prisma.Decimal; unit: string; unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal }>;
}) {
  return {
    id: order.id, orderNumber: order.orderNumber, customerId: order.customerId, status: order.status, fulfillmentType: order.fulfillmentType,
    note: order.note, currencyCode: order.currencyCode, subtotal: order.subtotal.toFixed(2), total: order.total.toFixed(2),
    version: order.version, createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(),
    lines: order.lines.map((line) => ({ id: line.id, productId: line.productId, productName: line.productName, sku: line.sku,
      quantity: line.quantity.toFixed(3), unit: line.unit, unitPrice: line.unitPrice.toFixed(2), lineTotal: line.lineTotal.toFixed(2) })),
  };
}

export async function listCommerceOrders(actor: OrderActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "orders.read")) throw new OrderError("Permission insuffisante.", "FORBIDDEN");
  const orders = await prisma.order.findMany({ where: { commerceId: actor.commerceId, deletedAt: null },
    include: { lines: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" }, take: 100 });
  return orders.map(snapshot);
}

async function deductCompletedOrderStock(
  tx: Prisma.TransactionClient,
  actor: OrderActor,
  deviceId: string,
  order: { id: string; orderNumber: string; lines: Array<{ productId: string | null; quantity: Prisma.Decimal }> },
) {
  const productIds = [...new Set(order.lines.flatMap((line) => line.productId ? [line.productId] : []))];
  if (productIds.length === 0) return;
  const products = await tx.product.findMany({
    where: { commerceId: actor.commerceId, id: { in: productIds } },
    select: { id: true, name: true, sku: true, unit: true, kind: true, trackInventory: true },
  });
  const tracked = new Set(products.filter((product) => product.kind === "GOODS" && product.trackInventory).map((product) => product.id));
  for (const line of order.lines) {
    if (!line.productId || !tracked.has(line.productId)) continue;
    const balance = await tx.inventoryBalance.findUnique({
      where: { commerceId_productId: { commerceId: actor.commerceId, productId: line.productId } },
    });
    const before = balance?.quantity ?? new Prisma.Decimal(0);
    const after = before.minus(line.quantity);
    if (after.isNegative()) throw new OrderError(`Stock insuffisant pour terminer la commande ${order.orderNumber} (produit ${line.productId}).`, "CONFLICT");
    const version = (balance?.version ?? 0) + 1;
    const updated = await tx.inventoryBalance.upsert({
      where: { commerceId_productId: { commerceId: actor.commerceId, productId: line.productId } },
      create: { commerceId: actor.commerceId, productId: line.productId, quantity: after, version },
      update: { quantity: after, version },
    });
    const idempotencyKey = "order-complete:" + createHash("sha256").update(order.id + ":" + line.productId).digest("hex");
    const quantityDelta = line.quantity.negated();
    await tx.inventoryMovement.create({
      data: {
        id: randomBytes(16).toString("hex"), commerceId: actor.commerceId, productId: line.productId,
        actorId: actor.userId, deviceId, idempotencyKey,
        payloadHash: createHash("sha256").update(JSON.stringify({ orderId: order.id, productId: line.productId, quantityDelta: quantityDelta.toFixed(3), version })).digest("hex"),
        type: "ISSUE", quantityDelta, quantityAfter: updated.quantity,
        reason: "Sortie automatique à la clôture de la commande", reference: order.orderNumber, version,
      },
    });
    await tx.inventoryChange.create({
      data: { commerceId: actor.commerceId, productId: line.productId, serverVersion: version,
        data: { productId: line.productId, quantity: updated.quantity.toFixed(3), version, updatedAt: updated.updatedAt.toISOString() } },
    });
  }
}

export async function applyOrderMutation(actor: OrderActor, deviceId: string, mutation: SyncMutation) {
  if (mutation.entity !== "order") throw new OrderError("Entité commande attendue.");
  const payloadHash = createHash("sha256").update(JSON.stringify({ entity: mutation.entity, entityId: mutation.entityId,
    operation: mutation.operation, payload: mutation.payload, baseVersion: mutation.baseVersion, localVersion: mutation.localVersion })).digest("hex");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', actor.commerceId);
    const prior = await tx.orderMutation.findUnique({ where: { commerceId_idempotencyKey: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey } } });
    if (prior) {
      if (prior.payloadHash !== payloadHash) throw new OrderError("Clé d’idempotence réutilisée avec un contenu différent.", "CONFLICT");
      return { ...(prior.response as Prisma.JsonObject), status: "duplicate" as const };
    }

    let order;
    if (mutation.operation === "create") {
      await authorize(tx, actor, "orders.create");
      if (mutation.baseVersion !== null && mutation.baseVersion !== 0) throw new OrderError("Version initiale de commande invalide.");
      const input = parseInput(mutation.payload!);
      if (input.customerId && !await tx.customer.findFirst({ where: { id: input.customerId, commerceId: actor.commerceId, deletedAt: null } })) {
        throw new OrderError("Le client sélectionné n’existe plus dans ce commerce.", "DEPENDENCY_MISSING");
      }
      const products = await tx.product.findMany({ where: { commerceId: actor.commerceId, id: { in: input.lines.map((line) => line.productId) },
        status: "ACTIVE", deletedAt: null } });
      if (products.length !== input.lines.length) throw new OrderError("Un ou plusieurs produits sont indisponibles.", "NOT_FOUND");
      const currencyCodes = new Set(products.map((product) => product.currencyCode));
      if (currencyCodes.size !== 1) throw new OrderError("Tous les articles d’une commande doivent utiliser la même devise.");
      const productById = new Map(products.map((product) => [product.id, product]));
      const lineData = input.lines.map((line) => {
        const product = productById.get(line.productId)!;
        const quantity = new Prisma.Decimal(line.quantity);
        const lineTotal = product.price.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        return { id: randomBytes(16).toString("hex"), commerceId: actor.commerceId, productId: product.id,
          productName: product.name, sku: product.sku, quantity, unit: product.unit, unitPrice: product.price, lineTotal };
      });
      const subtotal = lineData.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0)).toDecimalPlaces(2);
      const orderNumber = "CG-" + Date.now().toString(36).toUpperCase() + "-" + randomBytes(3).toString("hex").toUpperCase();
      const createdOrder = await tx.order.create({ data: { id: mutation.entityId, commerceId: actor.commerceId, orderNumber, customerId: input.customerId,
        status: "DRAFT", fulfillmentType: input.fulfillmentType, note: input.note, currencyCode: [...currencyCodes][0]!,
        subtotal, total: subtotal, createdBy: actor.userId, version: 1 } });
      await tx.orderLine.createMany({ data: lineData.map((line) => ({ ...line, orderId: createdOrder.id })) });
      order = await tx.order.findUniqueOrThrow({ where: { id: createdOrder.id }, include: { lines: true } });
    } else {
      if (mutation.operation === "delete") throw new OrderError("Une commande ne peut pas être supprimée : utilisez le statut ANNULÉ.");
      await authorize(tx, actor, "orders.update");
      const current = await tx.order.findFirst({ where: { id: mutation.entityId, commerceId: actor.commerceId, deletedAt: null }, include: { lines: true } });
      if (!current) throw new OrderError("Commande introuvable.", "NOT_FOUND");
      if (mutation.baseVersion === null || mutation.baseVersion !== current.version) {
        return { idempotencyKey: mutation.idempotencyKey, status: "conflict" as const, serverVersion: current.version,
          current: { deleted: false, data: snapshot(current) as unknown as JsonValue } };
      }
      if (!mutation.payload || typeof mutation.payload !== "object" || Array.isArray(mutation.payload)) throw new OrderError("Transition de commande invalide.");
      const nextStatus = (mutation.payload as Record<string, JsonValue>).status;
      if (typeof nextStatus !== "string" || !Object.values(OrderStatus).includes(nextStatus as OrderStatus) ||
          !transitions[current.status].includes(nextStatus as OrderStatus)) throw new OrderError("Cette transition de statut n’est pas autorisée.");
      const requiredPermission: Permission = nextStatus === "CANCELLED" ? "orders.manage" : "orders.update";
      await authorize(tx, actor, requiredPermission);
      if (nextStatus === "COMPLETED") await deductCompletedOrderStock(tx, actor, deviceId, current);
      order = await tx.order.update({ where: { id: current.id }, data: { status: nextStatus as OrderStatus, version: { increment: 1 } }, include: { lines: true } });
    }

    const data = snapshot(order);
    const change = await tx.orderChange.create({ data: { commerceId: actor.commerceId, orderId: order.id, serverVersion: order.version, data } });
    const response = { idempotencyKey: mutation.idempotencyKey, status: "applied" as const, serverVersion: order.version, changeCursor: change.sequence.toString() };
    await tx.orderMutation.create({ data: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey, deviceId, payloadHash, response } });
    await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "order." + mutation.operation,
      entityType: "order", entityId: order.id, metadata: { orderNumber: order.orderNumber, status: order.status, total: order.total.toFixed(2), currencyCode: order.currencyCode } } });
    return response;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function pullCommerceOrderChanges(actor: OrderActor, rawCursor: string | null, limit = 100) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "orders.read")) throw new OrderError("Permission insuffisante.", "FORBIDDEN");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new OrderError("Limite de synchronisation invalide.");
  const after = readCursor(actor.commerceId, rawCursor);
  const rows = await prisma.orderChange.findMany({ where: { commerceId: actor.commerceId, sequence: { gt: after } },
    orderBy: { sequence: "asc" }, take: limit + 1 });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page.length ? page[page.length - 1]!.sequence : after;
  return { protocolVersion: 1 as const, changes: page.map((row) => ({ changeCursor: makeCursor(actor.commerceId, row.sequence),
    entity: "order" as const, entityId: row.orderId, serverVersion: row.serverVersion, deleted: false,
    data: row.data as JsonValue | null })), nextCursor: makeCursor(actor.commerceId, last), hasMore };
}
