import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "../server/prisma";
import { hasPermission } from "../auth/permissions";
import type { DiningActor } from "./dining";

export class DiningQrError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" | "NOT_FOUND" | "CONFIGURATION" = "INVALID") {
    super(message);
    this.name = "DiningQrError";
  }
}

type QrPayload = { commerceId: string; tableId: string; version: number };

function secret(): string {
  const value = process.env.SYNC_CURSOR_SECRET;
  if (!value || Buffer.byteLength(value) < 32) {
    throw new DiningQrError("La configuration de signature des QR codes est indisponible.", "CONFIGURATION");
  }
  return value;
}

function sign(payload: string): Buffer {
  return createHmac("sha256", secret()).update("cybergrab:dining-table-qr:v1:" + payload).digest();
}

function encode(payload: QrPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return body + "." + sign(body).toString("base64url");
}

function decode(token: string): QrPayload {
  if (typeof token !== "string" || token.length > 2048) throw new DiningQrError("QR code invalide.");
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) throw new DiningQrError("QR code invalide.");
  const expected = sign(body);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new DiningQrError("QR code invalide.");
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new DiningQrError("QR code invalide.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DiningQrError("QR code invalide.");
  const payload = value as Record<string, unknown>;
  if (typeof payload.commerceId !== "string" || !payload.commerceId ||
      typeof payload.tableId !== "string" || !payload.tableId ||
      !Number.isSafeInteger(payload.version) || Number(payload.version) < 1) {
    throw new DiningQrError("QR code invalide.");
  }
  return { commerceId: payload.commerceId, tableId: payload.tableId, version: Number(payload.version) };
}

async function authorize(actor: DiningActor) {
  const membership = await prisma.membership.findFirst({
    where: { id: actor.membershipId, userId: actor.userId, commerceId: actor.commerceId,
      active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } },
    select: { role: true },
  });
  if (!membership || !hasPermission(membership.role, "dining.manage")) {
    throw new DiningQrError("Permission insuffisante pour gérer les QR codes.", "FORBIDDEN");
  }
}

export async function getDiningTableQr(actor: DiningActor, tableId: string) {
  await authorize(actor);
  const table = await prisma.diningTable.findFirst({
    where: { id: tableId, commerceId: actor.commerceId, deletedAt: null, area: { deletedAt: null, isActive: true } },
    select: { id: true, commerceId: true, qrVersion: true },
  });
  if (!table) throw new DiningQrError("Table introuvable ou inactive.", "NOT_FOUND");
  return { token: encode({ commerceId: table.commerceId, tableId: table.id, version: table.qrVersion }), version: table.qrVersion };
}

export async function rotateDiningTableQr(actor: DiningActor, tableId: string) {
  await authorize(actor);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', actor.commerceId);
    const current = await tx.diningTable.findFirst({
      where: { id: tableId, commerceId: actor.commerceId, deletedAt: null, area: { deletedAt: null, isActive: true } },
      select: { id: true, commerceId: true, qrVersion: true },
    });
    if (!current) throw new DiningQrError("Table introuvable ou inactive.", "NOT_FOUND");
    const updated = await tx.diningTable.update({
      where: { id: current.id },
      data: { qrVersion: { increment: 1 } },
      select: { id: true, commerceId: true, qrVersion: true },
    });
    await tx.auditLog.create({
      data: { commerceId: actor.commerceId, actorId: actor.userId, action: "dining.table.qr.rotate",
        entityType: "dining_table", entityId: tableId, metadata: { qrVersion: updated.qrVersion } },
    });
    return { token: encode({ commerceId: updated.commerceId, tableId: updated.id, version: updated.qrVersion }), version: updated.qrVersion };
  }, { isolationLevel: "Serializable" });
}

export async function resolveDiningTableQrContext(token: string) {
  const payload = decode(token);
  const table = await prisma.diningTable.findFirst({
    where: { id: payload.tableId, commerceId: payload.commerceId, qrVersion: payload.version,
      deletedAt: null, commerce: { status: "ACTIVE" }, area: { deletedAt: null, isActive: true } },
    select: { id: true, commerceId: true, qrVersion: true, label: true, area: { select: { name: true } }, commerce: { select: { name: true } } },
  });
  if (!table) throw new DiningQrError("Ce QR code a été désactivé ou la table n’est plus disponible.", "NOT_FOUND");
  return { commerceId: table.commerceId, tableId: table.id, qrVersion: table.qrVersion, commerceName: table.commerce.name,
    areaName: table.area.name, tableLabel: table.label };
}

export async function resolveDiningTableQr(token: string) {
  const table = await resolveDiningTableQrContext(token);
  return { commerceName: table.commerceName, areaName: table.areaName, tableLabel: table.tableLabel };
}
