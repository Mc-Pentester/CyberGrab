import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { SyncMutation } from "../sync/protocol";
import type { JsonValue } from "../offline/types";
import { hasPermission, type Permission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type InventoryActor = { userId: string; commerceId: string; membershipId: string };
export class InventoryError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" | "CONFLICT" | "NOT_FOUND" | "CONFIGURATION" = "INVALID") {
    super(message); this.name = "InventoryError";
  }
}
type MovementInput = { productId: string; type: "RECEIPT" | "ISSUE" | "ADJUSTMENT" | "COUNT"; quantityDelta: string; reason: string; reference: string | null };

function parseMovement(payload: JsonValue): MovementInput {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new InventoryError("Mouvement invalide.");
  const v = payload as Record<string, JsonValue>;
  const productId = typeof v.productId === "string" ? v.productId.trim() : "";
  const type = v.type;
  const quantityDelta = typeof v.quantityDelta === "string" ? v.quantityDelta.trim() : "";
  const reason = typeof v.reason === "string" ? v.reason.trim() : "";
  const reference = v.reference === null || v.reference === undefined || v.reference === "" ? null : typeof v.reference === "string" ? v.reference.trim() : undefined;
  if (!productId || productId.length > 128 || !["RECEIPT", "ISSUE", "ADJUSTMENT", "COUNT"].includes(String(type)) ||
      !/^-?\d{1,11}(?:\.\d{1,3})?$/.test(quantityDelta) || !reason || reason.length > 500 ||
      reference === undefined || (reference?.length ?? 0) > 120) throw new InventoryError("Les champs du mouvement sont invalides.");
  const delta = new Prisma.Decimal(quantityDelta);
  if (delta.isZero() || (type === "RECEIPT" && !delta.isPositive()) || (type === "ISSUE" && !delta.isNegative())) {
    throw new InventoryError("Le signe de la quantité ne correspond pas au type de mouvement.");
  }
  return { productId, type: type as MovementInput["type"], quantityDelta: delta.toFixed(3), reason, reference };
}

async function requireActor(tx: Prisma.TransactionClient, actor: InventoryActor, permission: Permission) {
  const membership = await tx.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, permission)) throw new InventoryError("Permission insuffisante.", "FORBIDDEN");
  return membership;
}
function cursorSecret(): Buffer {
  const secret = process.env.SYNC_CURSOR_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new InventoryError("SYNC_CURSOR_SECRET doit contenir au moins 32 octets.", "CONFIGURATION");
  return Buffer.from(secret, "utf8");
}
function makeCursor(commerceId: string, sequence: bigint): string {
  const value = sequence.toString();
  return value + "." + createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest("base64url");
}
function readCursor(commerceId: string, cursor: string | null): bigint {
  if (cursor === null) return BigInt(0);
  if (cursor.length > 256) throw new InventoryError("Curseur invalide.");
  const [value, signature, extra] = cursor.split(".");
  if (extra !== undefined || !/^\d{1,20}$/.test(value ?? "") || !signature) throw new InventoryError("Curseur invalide.");
  const expected = createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new InventoryError("Curseur invalide.");
  return BigInt(value);
}
function snapshot(row: { productId: string; quantity: Prisma.Decimal; version: number; updatedAt: Date; product: { name: string; sku: string | null; unit: string } }) {
  return { productId: row.productId, productName: row.product.name, sku: row.product.sku, unit: row.product.unit,
    quantity: row.quantity.toFixed(3), version: row.version, updatedAt: row.updatedAt.toISOString() };
}

export async function listInventory(actor: InventoryActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "inventory.read")) throw new InventoryError("Permission insuffisante.", "FORBIDDEN");
  const products = await prisma.product.findMany({ where: { commerceId: actor.commerceId, deletedAt: null, status: "ACTIVE", kind: "GOODS", trackInventory: true },
    select: { id: true, name: true, sku: true, unit: true, minimumStock: true, inventoryBalances: { select: { quantity: true, version: true, updatedAt: true }, take: 1 } },
    orderBy: { name: "asc" } });
  return products.map((p) => {
    const balance = p.inventoryBalances[0];
    return { productId: p.id, productName: p.name, sku: p.sku, unit: p.unit, quantity: balance?.quantity.toFixed(3) ?? "0.000",
      version: balance?.version ?? 0, minimumStock: p.minimumStock.toFixed(3), lowStock: (balance?.quantity ?? new Prisma.Decimal(0)).lte(p.minimumStock), updatedAt: balance?.updatedAt.toISOString() ?? new Date(0).toISOString() };
  });
}

export async function applyInventoryMutation(actor: InventoryActor, deviceId: string, mutation: SyncMutation) {
  if (mutation.entity !== "inventory-adjustment" || mutation.operation !== "create") throw new InventoryError("Opération de stock non prise en charge.");
  const input = parseMovement(mutation.payload!);
  const payloadHash = createHash("sha256").update(JSON.stringify({ entityId: mutation.entityId, ...input, baseVersion: mutation.baseVersion })).digest("hex");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', actor.commerceId);
    await requireActor(tx, actor, input.type === "COUNT" ? "inventory.count" : "inventory.adjust");
    const prior = await tx.inventoryMovement.findFirst({ where: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey } });
    if (prior) {
      if (prior.payloadHash !== payloadHash) throw new InventoryError("Clé d’idempotence réutilisée avec un contenu différent.", "CONFLICT");
      return { idempotencyKey: mutation.idempotencyKey, status: "duplicate" as const, serverVersion: prior.version, changeCursor: "0" };
    }
    const product = await tx.product.findFirst({ where: { id: input.productId, commerceId: actor.commerceId, deletedAt: null, status: "ACTIVE", kind: "GOODS", trackInventory: true } });
    if (!product) throw new InventoryError("Produit non suivi en stock ou introuvable.", "NOT_FOUND");
    const current = await tx.inventoryBalance.findUnique({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } },
      include: { product: { select: { name: true, sku: true, unit: true } } } });
    const currentVersion = current?.version ?? 0;
    if (mutation.baseVersion !== currentVersion) return { idempotencyKey: mutation.idempotencyKey, status: "conflict" as const,
      serverVersion: currentVersion, current: { deleted: false, data: (current ? snapshot(current) : { productId: product.id, productName: product.name, sku: product.sku,
        unit: product.unit, quantity: "0.000", version: 0, updatedAt: new Date(0).toISOString() }) as unknown as JsonValue } };
    const before = current?.quantity ?? new Prisma.Decimal(0);
    const delta = new Prisma.Decimal(input.quantityDelta);
    const after = before.plus(delta);
    if (after.isNegative()) throw new InventoryError("Stock insuffisant : une sortie ne peut pas rendre le stock négatif.");
    const version = currentVersion + 1;
    const balance = await tx.inventoryBalance.upsert({ where: { commerceId_productId: { commerceId: actor.commerceId, productId: product.id } },
      create: { commerceId: actor.commerceId, productId: product.id, quantity: after, version },
      update: { quantity: after, version }, include: { product: { select: { name: true, sku: true, unit: true } } } });
    const movement = await tx.inventoryMovement.create({ data: { id: mutation.entityId, commerceId: actor.commerceId, productId: product.id, actorId: actor.userId,
      deviceId, idempotencyKey: mutation.idempotencyKey, payloadHash, type: input.type, quantityDelta: delta, quantityAfter: after,
      reason: input.reason, reference: input.reference, version } });
    const data = snapshot(balance);
    await tx.inventoryChange.create({ data: { commerceId: actor.commerceId, productId: product.id, serverVersion: version, data } });
    await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "inventory.movement",
      entityType: "inventory", entityId: product.id, metadata: { movementId: movement.id, type: input.type, quantityDelta: delta.toFixed(3), quantityAfter: after.toFixed(3), reason: input.reason } } });
    return { idempotencyKey: mutation.idempotencyKey, status: "applied" as const, serverVersion: version, changeCursor: "0" };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new InventoryError("Ce mouvement a déjà été enregistré.", "CONFLICT");
    throw error;
  });
}

export async function pullInventoryChanges(actor: InventoryActor, cursor: string | null, limit = 100) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "inventory.read")) throw new InventoryError("Permission insuffisante.", "FORBIDDEN");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new InventoryError("Limite invalide.");
  const after = readCursor(actor.commerceId, cursor);
  const rows = await prisma.inventoryChange.findMany({ where: { commerceId: actor.commerceId, sequence: { gt: after } }, orderBy: { sequence: "asc" }, take: limit + 1 });
  const page = rows.slice(0, limit);
  const last = page.length ? page[page.length - 1]!.sequence : after;
  return { protocolVersion: 1 as const, changes: page.map((row) => ({ changeCursor: makeCursor(actor.commerceId, row.sequence),
    entity: "inventory-adjustment" as const, entityId: row.productId, serverVersion: row.serverVersion, deleted: false, data: row.data as JsonValue })),
    nextCursor: makeCursor(actor.commerceId, last), hasMore: rows.length > limit };
}

export async function listInventoryMovements(actor: InventoryActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "inventory.read")) throw new InventoryError("Permission insuffisante.", "FORBIDDEN");
  const rows = await prisma.inventoryMovement.findMany({ where: { commerceId: actor.commerceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
    include: { product: { select: { name: true, sku: true, unit: true } } } });
  return rows.map((row) => ({ id: row.id, productId: row.productId, productName: row.product.name, sku: row.product.sku,
    unit: row.product.unit, type: row.type, quantityDelta: row.quantityDelta.toFixed(3), quantityAfter: row.quantityAfter.toFixed(3),
    reason: row.reason, reference: row.reference, version: row.version, createdAt: row.createdAt.toISOString() }));
}
