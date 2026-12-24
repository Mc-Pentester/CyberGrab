import "server-only";

import { MembershipRole, Prisma, SessionStatus } from "@prisma/client";
import { hashPassword, normalizeEmail, validatePassword } from "./password";
import { canAssignRole, canManageMembership, hasPermission, type Permission } from "./permissions";
import { prisma } from "../server/prisma";

export type ActorContext = {
  userId: string;
  commerceId: string;
  membershipId: string;
};

export class UserManagementError extends Error {
  constructor(
    message: string,
    public readonly code: "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID" = "INVALID",
  ) {
    super(message);
    this.name = "UserManagementError";
  }
}

function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

async function requireActor(
  tx: Prisma.TransactionClient,
  actor: ActorContext,
  permission: Permission,
) {
  const membership = await tx.membership.findFirst({
    where: {
      id: actor.membershipId,
      userId: actor.userId,
      commerceId: actor.commerceId,
      active: true,
      user: { disabledAt: null },
      commerce: { status: "ACTIVE" },
    },
    select: { id: true, role: true },
  });
  if (!membership || !hasPermission(membership.role, permission)) {
    throw new UserManagementError("Permission insuffisante.", "FORBIDDEN");
  }
  return membership;
}

export async function listCommerceUsers(actor: ActorContext) {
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
  if (!membership || !hasPermission(membership.role, "users.read")) {
    throw new UserManagementError("Permission insuffisante.", "FORBIDDEN");
  }

  const rows = await prisma.membership.findMany({
    where: { commerceId: actor.commerceId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      role: true,
      active: true,
      createdAt: true,
      user: { select: { id: true, email: true, displayName: true, disabledAt: true } },
    },
  });

  return rows.map((row) => ({
    membershipId: row.id,
    userId: row.user.id,
    email: row.user.email,
    displayName: row.user.displayName,
    role: row.role,
    active: row.active && !row.user.disabledAt,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function createCommerceUser(
  actor: ActorContext,
  input: { email: string; displayName: string; password: string; role: MembershipRole },
) {
  const email = normalizeEmail(input.email);
  const displayName = cleanName(input.displayName);
  if (
    !email ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !displayName ||
    displayName.length > 120 ||
    typeof input.password !== "string"
  ) {
    throw new UserManagementError("Les informations du compte sont invalides.", "INVALID");
  }
  try {
    validatePassword(input.password);
  } catch (error) {
    throw new UserManagementError(error instanceof Error ? error.message : "Mot de passe invalide.", "INVALID");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "commerces" WHERE "id" = ${actor.commerceId} FOR UPDATE`;
    const currentActor = await requireActor(tx, actor, "users.create");
    if (!canAssignRole(currentActor.role, input.role)) {
      throw new UserManagementError("Vous ne pouvez pas attribuer ce rôle.", "FORBIDDEN");
    }

    let user = await tx.user.findUnique({
      where: { email },
      select: { id: true, email: true, displayName: true, disabledAt: true },
    });
    if (user?.disabledAt) {
      throw new UserManagementError("Ce compte est désactivé et ne peut pas être ajouté.", "CONFLICT");
    }

    if (!user) {
      const passwordHash = await hashPassword(input.password);
      user = await tx.user.create({
        data: { email, displayName, passwordHash },
        select: { id: true, email: true, displayName: true, disabledAt: true },
      });
    }

    const existing = await tx.membership.findUnique({
      where: { commerceId_userId: { commerceId: actor.commerceId, userId: user.id } },
      select: { id: true, active: true },
    });
    if (existing) {
      throw new UserManagementError(
        existing.active ? "Cet utilisateur appartient déjà à ce commerce." : "Une adhésion désactivée existe déjà pour cet utilisateur.",
        "CONFLICT",
      );
    }

    const membership = await tx.membership.create({
      data: { commerceId: actor.commerceId, userId: user.id, role: input.role },
      select: { id: true, role: true, active: true, createdAt: true },
    });
    await tx.auditLog.create({
      data: {
        commerceId: actor.commerceId,
        actorId: actor.userId,
        action: "user.membership.create",
        entityType: "membership",
        entityId: membership.id,
        metadata: { userId: user.id, role: membership.role, email: user.email },
      },
    });

    return {
      membershipId: membership.id,
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: membership.role,
      active: membership.active,
      createdAt: membership.createdAt.toISOString(),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function updateCommerceMembership(
  actor: ActorContext,
  membershipId: string,
  input: { role?: MembershipRole; active?: boolean },
) {
  if (!membershipId || membershipId.length > 128) {
    throw new UserManagementError("Adhésion invalide.", "INVALID");
  }
  if (input.role === undefined && input.active === undefined) {
    throw new UserManagementError("Aucune modification demandée.", "INVALID");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "commerces" WHERE "id" = ${actor.commerceId} FOR UPDATE`;
    const permission = input.active === false ? "users.deactivate" : "users.update";
    const currentActor = await requireActor(tx, actor, permission);
    const target = await tx.membership.findFirst({
      where: { id: membershipId, commerceId: actor.commerceId },
      select: {
        id: true,
        userId: true,
        role: true,
        active: true,
        user: { select: { email: true, disabledAt: true } },
      },
    });
    if (!target) throw new UserManagementError("Utilisateur introuvable dans ce commerce.", "NOT_FOUND");
    if (target.userId === actor.userId) {
      throw new UserManagementError("Vous ne pouvez pas modifier votre propre adhésion.", "FORBIDDEN");
    }
    if (!canManageMembership(currentActor.role, target.role)) {
      throw new UserManagementError("Vous ne pouvez pas gérer ce compte.", "FORBIDDEN");
    }
    if (input.role !== undefined && !canAssignRole(currentActor.role, input.role)) {
      throw new UserManagementError("Vous ne pouvez pas attribuer ce rôle.", "FORBIDDEN");
    }
    if (input.active === true && target.user.disabledAt) {
      throw new UserManagementError("Le compte utilisateur est désactivé globalement.", "CONFLICT");
    }

    if (input.active === false && target.role === "OWNER") {
      const activeOwners = await tx.membership.count({
        where: { commerceId: actor.commerceId, role: "OWNER", active: true },
      });
      if (activeOwners <= 1) {
        throw new UserManagementError("Le dernier propriétaire actif ne peut pas être désactivé.", "CONFLICT");
      }
    }

    const data: Prisma.MembershipUpdateInput = {};
    if (input.role !== undefined) data.role = input.role;
    if (input.active !== undefined) data.active = input.active;
    const updated = await tx.membership.update({
      where: { id: target.id },
      data,
      select: { id: true, role: true, active: true },
    });

    if (input.active === false || input.role !== undefined) {
      await tx.session.updateMany({
        where: { membershipId: target.id, status: SessionStatus.ACTIVE },
        data: { status: SessionStatus.REVOKED, revokedAt: new Date() },
      });
    }

    await tx.auditLog.create({
      data: {
        commerceId: actor.commerceId,
        actorId: actor.userId,
        action: input.active === false ? "user.membership.deactivate" : "user.membership.update",
        entityType: "membership",
        entityId: target.id,
        metadata: {
          email: target.user.email,
          previousRole: target.role,
          role: updated.role,
          active: updated.active,
        },
      },
    });

    return { membershipId: updated.id, role: updated.role, active: updated.active };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
