import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, ProductKind, ProductStatus } from "@prisma/client";
import type { SyncMutation } from "../sync/protocol";
import type { JsonValue } from "../offline/types";
import { hasPermission, type Permission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export type ProductActor = { userId: string; commerceId: string; membershipId: string };
export class ProductSyncError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" | "CONFLICT" | "NOT_FOUND" | "CONFIGURATION" = "INVALID") {
    super(message); this.name = "ProductSyncError";
  }
}

type ProductInput = {
  name: string; description: string | null; category: string | null; sku: string | null;
  barcode: string | null; kind: ProductKind; unit: string; price: string; currencyCode: string;
  trackInventory: boolean; status: ProductStatus;
};

function inputFromPayload(payload: JsonValue): ProductInput {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ProductSyncError("Fiche produit invalide.");
  const v = payload as Record<string, JsonValue>;
  const name = typeof v.name === "string" ? v.name.trim().replace(/\s+/g, " ") : "";
  const description = v.description === null || v.description === undefined ? null : typeof v.description === "string" ? v.description.trim() : undefined;
  const category = v.category === null || v.category === undefined || v.category === "" ? null : typeof v.category === "string" ? v.category.trim() : undefined;
  const sku = v.sku === null || v.sku === undefined || v.sku === "" ? null : typeof v.sku === "string" ? v.sku.trim() : undefined;
  const barcode = v.barcode === null || v.barcode === undefined || v.barcode === "" ? null : typeof v.barcode === "string" ? v.barcode.trim() : undefined;
  const unit = typeof v.unit === "string" ? v.unit.trim() : "";
  const price = typeof v.price === "string" ? v.price.trim() : typeof v.price === "number" && Number.isFinite(v.price) ? String(v.price) : "";
  const currencyCode = typeof v.currencyCode === "string" ? v.currencyCode.trim().toUpperCase() : "";
  if (!name || name.length > 160 || description === undefined || (description?.length ?? 0) > 2000 || category === undefined || (category?.length ?? 0) > 100 || sku === undefined || (sku?.length ?? 0) > 80 || barcode === undefined || (barcode?.length ?? 0) > 100 || !unit || unit.length > 32 || !/^\d{1,10}(?:\.\d{1,2})?$/.test(price) || !/^[A-Z]{3}$/.test(currencyCode)) {
    throw new ProductSyncError("Les champs du produit sont invalides.");
  }
  if (v.kind !== "GOODS" && v.kind !== "SERVICE") throw new ProductSyncError("Type de produit invalide.");
  if (typeof v.trackInventory !== "boolean") throw new ProductSyncError("Le suivi de stock doit être booléen.");
  if (v.status !== "ACTIVE" && v.status !== "ARCHIVED") throw new ProductSyncError("Statut du produit invalide.");
  return { name, description, category, sku, barcode, kind: v.kind, unit, price, currencyCode, trackInventory: v.trackInventory, status: v.status };
}

type ProductSnapshot = {
  id: string; sku: string | null; barcode: string | null; name: string; description: string | null; category: string | null;
  kind: ProductKind; unit: string; price: string; currencyCode: string; trackInventory: boolean; status: ProductStatus;
  version: number; updatedAt: string;
};

function productData(product: {
  id: string; sku: string | null; barcode: string | null; name: string; description: string | null; category: string | null;
  kind: ProductKind; unit: string; price: Prisma.Decimal; currencyCode: string; trackInventory: boolean; status: ProductStatus;
  version: number; updatedAt: Date;
}): ProductSnapshot {
  return { id: product.id, sku: product.sku, barcode: product.barcode, name: product.name, description: product.description,
    category: product.category, kind: product.kind, unit: product.unit, price: product.price.toFixed(2), currencyCode: product.currencyCode,
    trackInventory: product.trackInventory, status: product.status, version: product.version, updatedAt: product.updatedAt.toISOString() };
}

async function requireProductActor(tx: Prisma.TransactionClient, actor: ProductActor, permission: Permission) {
  const membership = await tx.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, permission)) throw new ProductSyncError("Permission insuffisante.", "FORBIDDEN");
  return membership;
}

function cursorSecret(): Buffer {
  const secret = process.env.SYNC_CURSOR_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new ProductSyncError("SYNC_CURSOR_SECRET doit contenir au moins 32 octets.", "CONFIGURATION");
  return Buffer.from(secret, "utf8");
}
function makeCursor(commerceId: string, sequence: bigint): string {
  const value = sequence.toString();
  const signature = createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest("base64url");
  return value + "." + signature;
}
function readCursor(commerceId: string, cursor: string | null): bigint {
  if (cursor === null) return BigInt(0);
  if (cursor.length > 256) throw new ProductSyncError("Curseur de synchronisation invalide.");
  const [value, signature, extra] = cursor.split(".");
  if (extra !== undefined || !/^\d{1,20}$/.test(value ?? "") || !signature) throw new ProductSyncError("Curseur de synchronisation invalide.");
  const expected = createHmac("sha256", cursorSecret()).update(commerceId + ":" + value).digest();
  let actual: Buffer;
  try { actual = Buffer.from(signature, "base64url"); } catch { throw new ProductSyncError("Curseur de synchronisation invalide."); }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new ProductSyncError("Curseur de synchronisation invalide.");
  return BigInt(value);
}

export async function listCommerceProducts(actor: ProductActor) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "products.read")) throw new ProductSyncError("Permission insuffisante.", "FORBIDDEN");
  const products = await prisma.product.findMany({ where: { commerceId: actor.commerceId, deletedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  return products.map((product) => ({ ...productData(product), price: product.price.toFixed(2), serverVersion: product.version }));
}

export async function applyProductMutation(actor: ProductActor, deviceId: string, mutation: SyncMutation) {
  if (mutation.entity !== "product") throw new ProductSyncError("Seules les mutations produit sont acceptées.", "INVALID");
  const payloadHash = createHash("sha256").update(JSON.stringify({ entity: mutation.entity, entityId: mutation.entityId, operation: mutation.operation,
    payload: mutation.payload, baseVersion: mutation.baseVersion, localVersion: mutation.localVersion })).digest("hex");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', actor.commerceId);
    const prior = await tx.productMutation.findUnique({ where: { commerceId_idempotencyKey: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey } } });
    if (prior) {
      if (prior.payloadHash !== payloadHash) throw new ProductSyncError("Clé d’idempotence déjà utilisée avec un contenu différent.", "CONFLICT");
      return { ...(prior.response as Prisma.JsonObject), status: "duplicate" as const };
    }
    const permission: Permission = mutation.operation === "create" ? "products.create" : mutation.operation === "delete" ? "products.archive" : "products.update";
    await requireProductActor(tx, actor, permission);
    let product;
    if (mutation.operation === "create") {
      if (mutation.baseVersion !== null && mutation.baseVersion !== 0) throw new ProductSyncError("Version initiale invalide.");
      const input = inputFromPayload(mutation.payload!);
      const existing = await tx.product.findFirst({ where: { id: mutation.entityId, commerceId: actor.commerceId } });
      if (existing) throw new ProductSyncError("Ce produit existe déjà.", "CONFLICT");
      product = await tx.product.create({ data: { id: mutation.entityId, commerceId: actor.commerceId, ...input, price: new Prisma.Decimal(input.price), version: 1 } });
    } else {
      const current = await tx.product.findFirst({ where: { id: mutation.entityId, commerceId: actor.commerceId, deletedAt: null } });
      if (!current) throw new ProductSyncError("Produit introuvable dans ce commerce.", "NOT_FOUND");
      if (mutation.baseVersion === null || mutation.baseVersion !== current.version) {
        return { idempotencyKey: mutation.idempotencyKey, status: "conflict" as const, serverVersion: current.version,
          current: { deleted: false, data: productData(current) as unknown as JsonValue } };
      }
      if (mutation.operation === "delete") {
        product = await tx.product.update({ where: { id: current.id }, data: { status: "ARCHIVED", deletedAt: new Date(), version: { increment: 1 } } });
      } else {
        const input = inputFromPayload(mutation.payload!);
        if (input.status === "ARCHIVED") await requireProductActor(tx, actor, "products.archive");
        product = await tx.product.update({ where: { id: current.id }, data: { ...input, price: new Prisma.Decimal(input.price), version: { increment: 1 } } });
      }
    }
    const deleted = product.deletedAt !== null;
    const snapshot = deleted ? null : productData(product);
    const change = await tx.productChange.create({ data: { commerceId: actor.commerceId, productId: product.id, serverVersion: product.version, deleted,
      data: snapshot === null ? Prisma.JsonNull : snapshot } });
    const response = { idempotencyKey: mutation.idempotencyKey, status: "applied" as const, serverVersion: product.version, changeCursor: change.sequence.toString() };
    await tx.productMutation.create({ data: { commerceId: actor.commerceId, idempotencyKey: mutation.idempotencyKey, deviceId, payloadHash, response } });
    await tx.auditLog.create({ data: { commerceId: actor.commerceId, actorId: actor.userId, action: "product." + mutation.operation,
      entityType: "product", entityId: product.id, metadata: { sku: product.sku, name: product.name, version: product.version } } });
    return response;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ProductSyncError("Cette référence SKU ou ce code-barres existe déjà dans ce commerce.", "CONFLICT");
    }
    throw error;
  });
}

export async function pullCommerceProductChanges(actor: ProductActor, cursor: string | null, limit = 100) {
  const membership = await prisma.membership.findFirst({ where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
    active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } }, select: { role: true } });
  if (!membership || !hasPermission(membership.role, "products.read")) throw new ProductSyncError("Permission insuffisante.", "FORBIDDEN");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new ProductSyncError("Limite de synchronisation invalide.");
  const after = readCursor(actor.commerceId, cursor);
  const rows = await prisma.productChange.findMany({ where: { commerceId: actor.commerceId, sequence: { gt: after } }, orderBy: { sequence: "asc" }, take: limit + 1 });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page.length ? page[page.length - 1]!.sequence : after;
  return { protocolVersion: 1 as const, changes: page.map((row) => ({ changeCursor: makeCursor(actor.commerceId, row.sequence), entity: "product" as const,
    entityId: row.productId, serverVersion: row.serverVersion, deleted: row.deleted, data: row.data as JsonValue | null })), nextCursor: makeCursor(actor.commerceId, last), hasMore };
}
