import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma, OrderFulfillmentType, OrderStatus, PaymentMethod } from "@prisma/client";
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
type OrderInput = { customerId: string | null; fulfillmentType: OrderFulfillmentType; note: string | null; lines: OrderLineInput[];
  fulfillmentContactName: string | null; fulfillmentPhone: string | null; deliveryAddress: string | null;
  deliveryInstructions: string | null; pickupAt: Date | null; deliveryFee: string };
const fulfillmentTypes = new Set(Object.values(OrderFulfillmentType));
const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  DRAFT: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_PREPARATION", "READY", "READY_FOR_PICKUP", "READY_FOR_DELIVERY", "COMPLETED", "CANCELLED"],
  IN_PREPARATION: ["READY", "READY_FOR_PICKUP", "READY_FOR_DELIVERY", "CANCELLED"],
  READY: ["COMPLETED", "PICKED_UP", "OUT_FOR_DELIVERY", "CANCELLED"],
  READY_FOR_PICKUP: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: [],
  READY_FOR_DELIVERY: ["OUT_FOR_DELIVERY", "CANCELLED"],
  OUT_FOR_DELIVERY: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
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
  const contactName = value.fulfillmentContactName == null || value.fulfillmentContactName === "" ? null : typeof value.fulfillmentContactName === "string" ? value.fulfillmentContactName.trim() : undefined;
  const phone = value.fulfillmentPhone == null || value.fulfillmentPhone === "" ? null : typeof value.fulfillmentPhone === "string" ? value.fulfillmentPhone.trim() : undefined;
  const address = value.deliveryAddress == null || value.deliveryAddress === "" ? null : typeof value.deliveryAddress === "string" ? value.deliveryAddress.trim() : undefined;
  const instructions = value.deliveryInstructions == null || value.deliveryInstructions === "" ? null : typeof value.deliveryInstructions === "string" ? value.deliveryInstructions.trim() : undefined;
  const pickupRaw = value.pickupAt == null || value.pickupAt === "" ? null : typeof value.pickupAt === "string" ? value.pickupAt : undefined;
  const fee = value.deliveryFee == null ? "0" : typeof value.deliveryFee === "string" || typeof value.deliveryFee === "number" ? String(value.deliveryFee) : "";
  if (contactName === undefined || phone === undefined || address === undefined || instructions === undefined ||
      (contactName?.length ?? 0) > 120 || (phone?.length ?? 0) > 40 || (address?.length ?? 0) > 500 ||
      (instructions?.length ?? 0) > 1000 || !/^\d{1,10}(?:\.\d{1,2})?$/.test(fee) || new Prisma.Decimal(fee).isNegative() ||
      pickupRaw === undefined || (pickupRaw !== null && !Number.isFinite(Date.parse(pickupRaw)))) throw new OrderError("Les informations de retrait ou de livraison sont invalides.");
  if (fulfillmentType === "DELIVERY" && (!phone || !address)) throw new OrderError("Une adresse et un téléphone sont obligatoires pour une livraison.");
  if (fulfillmentType === "PICKUP" && !phone) throw new OrderError("Un téléphone est obligatoire pour confirmer le retrait.");
  if (fulfillmentType !== "DELIVERY" && new Prisma.Decimal(fee).gt(0)) throw new OrderError("Les frais ne s’appliquent qu’aux livraisons.");
  return { customerId, fulfillmentType: fulfillmentType as OrderFulfillmentType, note, lines,
    fulfillmentContactName: contactName, fulfillmentPhone: phone, deliveryAddress: address,
    deliveryInstructions: instructions, pickupAt: pickupRaw ? new Date(pickupRaw) : null, deliveryFee: fee };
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
  lines: Array<{ id: string; productId: string | null; productName: string; sku: string | null; quantity: Prisma.Decimal; unit: string; unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal; note?: string | null; kitchenStatus?: string; kitchenVersion?: number; kitchenAcceptedAt?: Date | null; kitchenStartedAt?: Date | null; kitchenReadyAt?: Date | null; kitchenServedAt?: Date | null }>;
  tableId?: string | null; diningVisitId?: string | null; guestName?: string | null;
  fulfillmentContactName?: string | null; fulfillmentPhone?: string | null; deliveryAddress?: string | null;
  deliveryInstructions?: string | null; pickupAt?: Date | null; deliveryFee?: Prisma.Decimal;
  table?: { label: string; area: { name: string } } | null;
  payments?: Array<{ id: string; method: PaymentMethod; amount: Prisma.Decimal; currencyCode: string; reference: string | null; status: string; createdAt: Date; refunds: Array<{ amount: Prisma.Decimal }> }>;
}) {
  return {
    id: order.id, orderNumber: order.orderNumber, customerId: order.customerId, status: order.status, fulfillmentType: order.fulfillmentType,
    note: order.note, currencyCode: order.currencyCode, subtotal: order.subtotal.toFixed(2), total: order.total.toFixed(2),
    version: order.version, createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(),
    tableId: order.tableId ?? null, diningVisitId: order.diningVisitId ?? null, guestName: order.guestName ?? null,
    fulfillmentContactName: order.fulfillmentContactName ?? null, fulfillmentPhone: order.fulfillmentPhone ?? null,
    deliveryAddress: order.deliveryAddress ?? null, deliveryInstructions: order.deliveryInstructions ?? null,
    pickupAt: order.pickupAt?.toISOString() ?? null, deliveryFee: (order.deliveryFee ?? new Prisma.Decimal(0)).toFixed(2),
    tableLabel: order.table?.label ?? null, areaName: order.table?.area.name ?? null,
    payments: (order.payments ?? []).map((payment) => ({ id: payment.id, method: payment.method, amount: payment.amount.toFixed(2), currencyCode: payment.currencyCode, reference: payment.reference, status: payment.status, createdAt: payment.createdAt.toISOString(), refundedAmount: payment.refunds.reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0)).toFixed(2) })),
    paidAmount: (order.payments ?? []).filter((payment) => payment.status === "CAPTURED").reduce((sum, payment) => sum.add(payment.amount.sub(payment.refunds.reduce((r, refund) => r.add(refund.amount), new Prisma.Decimal(0)))), new Prisma.Decimal(0)).toFixed(2),
    balanceDue: order.total.sub((order.payments ?? []).filter((payment) => payment.status === "CAPTURED").reduce((sum, payment) => sum.add(payment.amount.sub(payment.refunds.reduce((r, refund) => r.add(refund.amount), new Prisma.Decimal(0)))), new Prisma.Decimal(0))).toFixed(2),
    lines: order.lines.map((line) => ({ id: line.id, productId: line.productId, productName: line.productName, sku: line.sku,
      quantity: line.quantity.toFixed(3), unit: line.unit, unitPrice: line.unitPrice.toFixed(2), lineTotal: line.lineTotal.toFixed(2), note: line.note ?? null,
      kitchenStatus: line.kitchenStatus ?? "NEW", kitchenVersion: line.kitchenVersion ?? 1,
      kitchenAcceptedAt: line.kitchenAcceptedAt?.toISOString() ?? null, kitchenStartedAt: line.kitchenStartedAt?.toISOString() ?? null,
      kitchenReadyAt: line.kitchenReadyAt?.toISOString() ?? null, kitchenServedAt: line.kitchenServedAt?.toISOString() ?? null })),
  };
}

export async function listKitchenOrders(actor: OrderActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "kitchen.read")) throw new OrderError("Permission insuffisante.", "FORBIDDEN");
  const orders = await prisma.order.findMany({
    where: { commerceId: actor.commerceId, deletedAt: null, status: { in: ["CONFIRMED", "IN_PREPARATION", "READY"] },
      lines: { some: { kitchenStatus: { not: "SERVED" } } } },
    include: { lines: { orderBy: { createdAt: "asc" } }, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } },
    orderBy: { createdAt: "asc" }, take: 200,
  });
  return orders.map(snapshot);
}

export async function listCommerceOrders(actor: OrderActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "orders.read")) throw new OrderError("Permission insuffisante.", "FORBIDDEN");
  const orders = await prisma.order.findMany({ where: { commerceId: actor.commerceId, deletedAt: null },
    include: { lines: { orderBy: { createdAt: "asc" } }, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } }, orderBy: { createdAt: "desc" }, take: 100 });
  return orders.map(snapshot);
}

export async function applyOrderMutation(actor: OrderActor, deviceId: string, mutation: SyncMutation) {
  if (mutation.entity !== "order") throw new OrderError("Entité commande attendue.");
  const payloadHash = createHash("sha256").update(JSON.stringify({ entity: mutation.entity, entityId: mutation.entityId,
    operation: mutation.operation, payload: mutation.payload, baseVersion: mutation.baseVersion, localVersion: mutation.localVersion })).digest("hex");
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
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
        fulfillmentContactName: input.fulfillmentContactName, fulfillmentPhone: input.fulfillmentPhone,
        deliveryAddress: input.deliveryAddress, deliveryInstructions: input.deliveryInstructions,
        pickupAt: input.pickupAt, deliveryFee: new Prisma.Decimal(input.deliveryFee),
        subtotal, total: subtotal.add(new Prisma.Decimal(input.deliveryFee)).toDecimalPlaces(2), createdBy: actor.userId, version: 1 } });
      await tx.orderLine.createMany({ data: lineData.map((line) => ({ ...line, orderId: createdOrder.id })) });
      order = await tx.order.findUniqueOrThrow({ where: { id: createdOrder.id }, include: { lines: true, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } } });
    } else {
      if (mutation.operation === "delete") throw new OrderError("Une commande ne peut pas être supprimée : utilisez le statut ANNULÉ.");
      if (!mutation.payload || typeof mutation.payload !== "object" || Array.isArray(mutation.payload)) throw new OrderError("Transition de commande invalide.");
      const updatePayload = mutation.payload as Record<string, JsonValue>;
      const kitchenMutation = typeof updatePayload.kitchenLineId === "string";
      const paymentMutation = updatePayload.payment !== undefined;
      const refundMutation = updatePayload.refund !== undefined;
      if (paymentMutation && refundMutation) throw new OrderError("Une mutation financière ne peut contenir qu’une seule opération.");
      if ((paymentMutation || refundMutation) && (kitchenMutation || updatePayload.status !== undefined)) {
        throw new OrderError("Une mutation financière doit être isolée des changements de statut et de cuisine.");
      }
      await authorize(tx, actor, kitchenMutation ? "kitchen.manage" : paymentMutation ? "payments.create" : refundMutation ? "payments.refund" : "orders.update");
      const current = await tx.order.findFirst({ where: { id: mutation.entityId, commerceId: actor.commerceId, deletedAt: null }, include: { lines: true, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } } });
      if (!current) throw new OrderError("Commande introuvable.", "NOT_FOUND");
      if (mutation.baseVersion === null || mutation.baseVersion !== current.version) {
        return { idempotencyKey: mutation.idempotencyKey, status: "conflict" as const, serverVersion: current.version,
          current: { deleted: false, data: snapshot(current) as unknown as JsonValue } };
      }
      if (paymentMutation || refundMutation) {
        if (paymentMutation && (current.status === "CANCELLED" || ["COMPLETED", "PICKED_UP", "DELIVERED"].includes(current.status))) {
          throw new OrderError("Impossible d’encaisser une commande clôturée ou annulée.");
        }
        const paymentRows = await tx.payment.findMany({ where: { commerceId: actor.commerceId, orderId: current.id, status: "CAPTURED" }, include: { refunds: true } });
        const netPaid = paymentRows.reduce((sum, p) => sum.add(p.amount.sub(p.refunds.reduce((r, x) => r.add(x.amount), new Prisma.Decimal(0)))), new Prisma.Decimal(0));
        if (paymentMutation) {
          const input = updatePayload.payment;
          if (!input || typeof input !== "object" || Array.isArray(input)) throw new OrderError("Données de paiement invalides.");
          const v = input as Record<string, JsonValue>;
          const raw = typeof v.amount === "string" || typeof v.amount === "number" ? String(v.amount) : "";
          const method = v.method;
          const reference = v.reference == null || v.reference === "" ? null : typeof v.reference === "string" ? v.reference.trim() : undefined;
          if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw) || new Prisma.Decimal(raw).lte(0) || typeof method !== "string" ||
              !Object.values(PaymentMethod).includes(method as PaymentMethod) || reference === undefined || (reference?.length ?? 0) > 120) throw new OrderError("Montant, méthode ou référence invalides.");
          const amount = new Prisma.Decimal(raw);
          if (amount.gt(current.total.sub(netPaid))) throw new OrderError("Le paiement dépasse le solde restant.");
          const matchingAccounts = await tx.cashAccount.findMany({ where: { commerceId: actor.commerceId, currencyCode: current.currencyCode, isActive: true }, select: { id: true }, take: 2 });
          const cashAccountId = matchingAccounts.length === 1 ? matchingAccounts[0].id : null;
          const paymentId = randomBytes(16).toString("hex");
          await tx.payment.create({ data: { id: paymentId, commerceId: actor.commerceId, orderId: current.id,
            idempotencyKey: mutation.idempotencyKey, method: method as PaymentMethod, amount, currencyCode: current.currencyCode, reference, cashAccountId, createdBy: actor.userId } });
          if (cashAccountId) await tx.cashTransaction.create({ data: {
            id: randomBytes(16).toString("hex"), commerceId: actor.commerceId, cashAccountId, paymentId,
            type: "INCOME", amount, currencyCode: current.currencyCode, description: "Encaissement commande " + current.orderNumber,
            reference, occurredAt: new Date()
          } });
          await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "payment.captured", entityType: "order", entityId: current.id,
            metadata: { orderNumber: current.orderNumber, amount: amount.toFixed(2), currencyCode: current.currencyCode, method } } });
        } else {
          const input = updatePayload.refund;
          if (!input || typeof input !== "object" || Array.isArray(input)) throw new OrderError("Données de remboursement invalides.");
          const v = input as Record<string, JsonValue>;
          const paymentId = typeof v.paymentId === "string" ? v.paymentId : "";
          const raw = typeof v.amount === "string" || typeof v.amount === "number" ? String(v.amount) : "";
          const reason = typeof v.reason === "string" ? v.reason.trim() : "";
          const payment = paymentRows.find(p => p.id === paymentId);
          if (!payment || !/^\d{1,10}(?:\.\d{1,2})?$/.test(raw) || new Prisma.Decimal(raw).lte(0) || !reason || reason.length > 500) throw new OrderError("Paiement, montant ou motif de remboursement invalides.");
          const already = payment.refunds.reduce((sum, x) => sum.add(x.amount), new Prisma.Decimal(0));
          const amount = new Prisma.Decimal(raw);
          if (amount.gt(payment.amount.sub(already))) throw new OrderError("Le remboursement dépasse le montant encaissé.");
          const refundId = randomBytes(16).toString("hex");
          await tx.paymentRefund.create({ data: { id: refundId, commerceId: actor.commerceId, paymentId,
            idempotencyKey: mutation.idempotencyKey, amount, reason, createdBy: actor.userId } });
          if (payment.cashAccountId) await tx.cashTransaction.create({ data: {
            id: randomBytes(16).toString("hex"), commerceId: actor.commerceId, cashAccountId: payment.cashAccountId, refundId,
            type: "EXPENSE", amount, currencyCode: current.currencyCode, description: "Remboursement commande " + current.orderNumber,
            reference: reason, occurredAt: new Date()
          } });
          await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "payment.refunded", entityType: "order", entityId: current.id,
            metadata: { orderNumber: current.orderNumber, paymentId, amount: amount.toFixed(2), currencyCode: current.currencyCode, reason } } });
        }
        order = await tx.order.update({ where: { id: current.id }, data: { version: { increment: 1 } },
          include: { lines: true, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } } });
      } else if (kitchenMutation) {
        const line = current.lines.find((candidate) => candidate.id === updatePayload.kitchenLineId);
        const nextKitchenStatus = updatePayload.kitchenStatus;
        const allowed: Record<string, readonly string[]> = {
          NEW: ["ACCEPTED"], ACCEPTED: ["PREPARING"], PREPARING: ["READY"], READY: ["SERVED"], SERVED: [],
        };
        if (!line || typeof nextKitchenStatus !== "string" || !(allowed[line.kitchenStatus] ?? []).includes(nextKitchenStatus)) {
          throw new OrderError("Transition de préparation invalide ou article introuvable.");
        }
        const now = new Date();
        const timestamps = nextKitchenStatus === "ACCEPTED" ? { kitchenAcceptedAt: now } :
          nextKitchenStatus === "PREPARING" ? { kitchenStartedAt: now } :
          nextKitchenStatus === "READY" ? { kitchenReadyAt: now } :
          nextKitchenStatus === "SERVED" ? { kitchenServedAt: now } : {};
        await tx.orderLine.update({ where: { id: line.id }, data: {
          kitchenStatus: nextKitchenStatus as "ACCEPTED" | "PREPARING" | "READY" | "SERVED",
          kitchenVersion: { increment: 1 }, ...timestamps,
        } });
        order = await tx.order.update({ where: { id: current.id }, data: { version: { increment: 1 } },
          include: { lines: true, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } } });
      } else {
        const nextStatus = updatePayload.status;
        if (typeof nextStatus !== "string" || !Object.values(OrderStatus).includes(nextStatus as OrderStatus) ||
            !transitions[current.status].includes(nextStatus as OrderStatus)) throw new OrderError("Cette transition de statut n’est pas autorisée.");
        const pickupStatuses = new Set(["READY_FOR_PICKUP", "PICKED_UP"]);
        const deliveryStatuses = new Set(["READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED"]);
        if ((pickupStatuses.has(nextStatus) && current.fulfillmentType !== "PICKUP") ||
            (deliveryStatuses.has(nextStatus) && current.fulfillmentType !== "DELIVERY") ||
            (current.fulfillmentType === "PICKUP" && (nextStatus === "READY" || nextStatus === "COMPLETED")) ||
            (current.fulfillmentType === "DELIVERY" && (nextStatus === "READY" || nextStatus === "COMPLETED"))) {
          throw new OrderError("Ce statut ne correspond pas au mode de retrait ou de livraison de la commande.");
        }
        const requiredPermission: Permission = nextStatus === "CANCELLED" ? "orders.manage" : "orders.update";
        await authorize(tx, actor, requiredPermission);
        if (["COMPLETED", "PICKED_UP", "DELIVERED"].includes(nextStatus)) {
          const netPaid = current.payments.filter(p => p.status === "CAPTURED").reduce((sum, p) =>
            sum.add(p.amount.sub(p.refunds.reduce((r, refund) => r.add(refund.amount), new Prisma.Decimal(0)))), new Prisma.Decimal(0));
          if (netPaid.lt(current.total)) throw new OrderError("Impossible de clôturer : la commande n’est pas entièrement payée.");
        }

      // La sortie de stock est atomique avec la finalisation de la commande.
      // Le verrou commerce partagé avec les mouvements manuels sérialise les débits.
      if (["COMPLETED", "PICKED_UP", "DELIVERED"].includes(nextStatus)) {
        const soldProductIds = [...new Set(current.lines.filter((line) => line.productId !== null).map((line) => line.productId!))];
        const [trackedProducts, recipes] = await Promise.all([
          tx.product.findMany({ where: { commerceId: actor.commerceId, id: { in: soldProductIds }, kind: "GOODS", trackInventory: true },
            select: { id: true, name: true, sku: true, unit: true } }),
          tx.recipe.findMany({ where: { commerceId: actor.commerceId, productId: { in: soldProductIds }, isActive: true },
            include: {
              ingredients: {
                include: {
                  ingredient: {
                    select: { id: true, name: true, sku: true, unit: true, trackInventory: true, kind: true },
                  },
                },
              },
            },
          }),
        ]);
        const trackedById = new Map(trackedProducts.map((product) => [product.id, product]));
        const recipeByProduct = new Map(recipes.map((recipe) => [recipe.productId, recipe]));
        const required = new Map<string, { product: { id: string; name: string; sku: string | null; unit: string }; quantity: Prisma.Decimal }>();
        for (const line of current.lines) {
          if (!line.productId) continue;
          const recipe = recipeByProduct.get(line.productId);
          if (recipe) {
            if (recipe.ingredients.length === 0) throw new OrderError(`La recette « ${recipe.name} » ne contient aucun ingrédient.`, "DEPENDENCY_MISSING");
            for (const ingredientLine of recipe.ingredients) {
              const ingredient = ingredientLine.ingredient;
              if (!ingredient.trackInventory || ingredient.kind !== "GOODS") {
                throw new OrderError(`L’ingrédient « ${ingredient.name} » doit être suivi en stock.`, "DEPENDENCY_MISSING");
              }
              const amount = ingredientLine.quantity.mul(line.quantity);
              const previous = required.get(ingredient.id);
              required.set(ingredient.id, { product: ingredient, quantity: (previous?.quantity ?? new Prisma.Decimal(0)).add(amount) });
            }
          } else {
            const product = trackedById.get(line.productId);
            if (!product) continue;
            const previous = required.get(product.id);
            required.set(product.id, { product, quantity: (previous?.quantity ?? new Prisma.Decimal(0)).add(line.quantity) });
          }
        }
        for (const [productId, demand] of required) {
          const product = demand.product;
          const balance = await tx.inventoryBalance.findUnique({
            where: { commerceId_productId: { commerceId: actor.commerceId, productId } },
          });
          const before = balance?.quantity ?? new Prisma.Decimal(0);
          const delta = demand.quantity.negated();
          const after = before.plus(delta);
          if (after.isNegative()) {
            throw new OrderError(`Stock insuffisant pour « ${product.name} » : ${before.toFixed(3)} disponible(s), ${demand.quantity.toFixed(3)} requis.`, "DEPENDENCY_MISSING");
          }
          const idempotencyKey = `order:${current.id}:complete:${productId}`;
          const payloadHash = createHash("sha256").update(JSON.stringify({
            orderId: current.id, productId, quantity: demand.quantity.toFixed(3), orderNumber: current.orderNumber,
          })).digest("hex");
          const priorMovement = await tx.inventoryMovement.findFirst({ where: { commerceId: actor.commerceId, idempotencyKey } });
          if (priorMovement) {
            if (priorMovement.payloadHash !== payloadHash) throw new OrderError("Sortie de stock déjà enregistrée avec un contenu différent.", "CONFLICT");
            continue;
          }
          const version = (balance?.version ?? 0) + 1;
          const updatedBalance = await tx.inventoryBalance.upsert({
            where: { commerceId_productId: { commerceId: actor.commerceId, productId } },
            create: { commerceId: actor.commerceId, productId, quantity: after, version },
            update: { quantity: after, version },
          });
          const movementId = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
          await tx.inventoryMovement.create({ data: {
            id: movementId, commerceId: actor.commerceId, productId, actorId: actor.userId,
            deviceId: "server-order-workflow", idempotencyKey, payloadHash, type: "ISSUE",
            quantityDelta: delta, quantityAfter: after, reason: `Consommation — commande ${current.orderNumber}`,
            reference: current.orderNumber, version,
          } });
          await tx.inventoryChange.create({ data: {
            commerceId: actor.commerceId, productId, serverVersion: version,
            data: { productId, productName: product.name, sku: product.sku, unit: product.unit,
              quantity: updatedBalance.quantity.toFixed(3), version, updatedAt: updatedBalance.updatedAt.toISOString() },
          } });
          await tx.auditLog.create({ data: {
            commerceId: actor.commerceId, actorId: actor.userId, action: "inventory.order_issue",
            entityType: "inventory", entityId: productId,
            metadata: { orderId: current.id, orderNumber: current.orderNumber, movementId, quantityDelta: delta.toFixed(3),
              quantityAfter: after.toFixed(3), currencyCode: current.currencyCode, source: recipeByProduct.size ? "recipe-or-direct-product" : "direct-product" },
          } });
        }
      }

      order = await tx.order.update({ where: { id: current.id }, data: { status: nextStatus as OrderStatus, version: { increment: 1 } }, include: { lines: true, payments: { include: { refunds: true } }, table: { select: { label: true, area: { select: { name: true } } } } } });
      }
    }

    const data = snapshot(order);
    const change = await tx.orderChange.create({ data: { commerceId: actor.commerceId, orderId: order.id, serverVersion: order.version, data } });
    const response = { idempotencyKey: mutation.idempotencyKey, status: "applied" as const, serverVersion: order.version, changeCursor: change.sequence.toString() };
    await tx.orderMutation.create({ data: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey, deviceId, payloadHash, response } });
    await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "order." + mutation.operation,
      entityType: "order", entityId: order.id, metadata: { orderNumber: order.orderNumber, status: order.status, total: order.total.toFixed(2), currencyCode: order.currencyCode } } });
    return response;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
        continue;
      }
      throw error;
    }
  }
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
