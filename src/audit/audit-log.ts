import "server-only";

import { MembershipRole, Prisma } from "@prisma/client";
import { prisma } from "../server/prisma";

export type AuditActor = { userId: string; commerceId: string; membershipId: string };
export type AuditFilters = {
  search?: string;
  action?: string;
  entityType?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
};

export class AuditLogAccessError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "INVALID" = "INVALID") {
    super(message);
    this.name = "AuditLogAccessError";
  }
}

const REDACTED_KEYS = /password|token|secret|hash|cookie|authorization|credential|api.?key/i;

function safeMetadata(value: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => safeMetadata(item) ?? null);
  const safe: Prisma.JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    if (REDACTED_KEYS.test(key)) continue;
    safe[key] = safeMetadata(item as Prisma.JsonValue) as Prisma.JsonValue;
  }
  return safe;
}

export async function listCommerceAuditLogs(actor: AuditActor, filters: AuditFilters = {}) {
  const membership = await prisma.membership.findFirst({
    where: {
      id: actor.membershipId,
      userId: actor.userId,
      commerceId: actor.commerceId,
      active: true,
      user: { disabledAt: null },
      commerce: { status: "ACTIVE" },
    },
    select: { role: true },
  });
  if (!membership || !([MembershipRole.OWNER, MembershipRole.ADMIN] as MembershipRole[]).includes(membership.role)) {
    throw new AuditLogAccessError("Accès au journal d’audit interdit.", "FORBIDDEN");
  }

  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 25;
  if (!Number.isInteger(page) || page < 1 || page > 100_000 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new AuditLogAccessError("Paramètres de pagination invalides.");
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    throw new AuditLogAccessError("La période demandée est invalide.");
  }

  const search = filters.search?.trim();
  const where: Prisma.AuditLogWhereInput = {
    commerceId: actor.commerceId,
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.from || filters.to ? {
      createdAt: {
        ...(filters.from ? { gte: filters.from } : {}),
        ...(filters.to ? { lte: filters.to } : {}),
      },
    } : {}),
    ...(search ? {
      OR: [
        { action: { contains: search, mode: "insensitive" } },
        { entityType: { contains: search, mode: "insensitive" } },
        { entityId: { contains: search, mode: "insensitive" } },
      ],
    } : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        actorId: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        createdAt: true,
      },
    }),
    prisma.auditLog.count({ where }),
  ]);

  const actorIds = [...new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id)))];
  const users = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds }, memberships: { some: { commerceId: actor.commerceId } } },
        select: { id: true, displayName: true, email: true },
      })
    : [];
  const actors = new Map(users.map((user) => [user.id, { displayName: user.displayName, email: user.email }]));

  return {
    entries: rows.map((row) => ({
      id: row.id,
      actor: row.actorId ? actors.get(row.actorId) ?? null : null,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      metadata: safeMetadata(row.metadata),
      createdAt: row.createdAt.toISOString(),
    })),
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  };
}
