import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { SessionStatus } from "@prisma/client";
import { prisma } from "../server/prisma";

export const SESSION_COOKIE_NAME = "cybergrab_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LAST_SEEN_WRITE_INTERVAL_MS = 5 * 60 * 1000;

export function createOpaqueSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

export async function createSession(input: {
  userId: string;
  commerceId: string;
  membershipId: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = createOpaqueSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await prisma.$transaction(async (tx) => {
    const session = await tx.session.create({
      data: {
        tokenHash: hashSessionToken(token),
        userId: input.userId,
        commerceId: input.commerceId,
        membershipId: input.membershipId,
        expiresAt,
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        commerceId: input.commerceId,
        actorId: input.userId,
        action: "auth.session.create",
        entityType: "session",
        entityId: session.id,
        metadata: { membershipId: input.membershipId },
      },
    });
  });

  return { token, expiresAt };
}

export async function resolveSession(token: string) {
  if (!token || token.length > 128) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: {
      id: true,
      status: true,
      expiresAt: true,
      lastSeenAt: true,
      user: {
        select: { id: true, email: true, displayName: true, disabledAt: true },
      },
      commerce: {
        select: { id: true, name: true, slug: true, status: true },
      },
      membership: {
        select: { id: true, role: true, active: true },
      },
    },
  });

  if (!session || session.status !== SessionStatus.ACTIVE) return null;

  const now = new Date();
  if (session.expiresAt <= now) {
    await prisma.session.updateMany({
      where: { id: session.id, status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.EXPIRED },
    });
    return null;
  }

  if (
    session.user.disabledAt ||
    !session.membership.active ||
    session.commerce.status !== "ACTIVE"
  ) {
    await prisma.session.updateMany({
      where: { id: session.id, status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.REVOKED, revokedAt: now },
    });
    return null;
  }

  if (now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_WRITE_INTERVAL_MS) {
    await prisma.session.updateMany({
      where: { id: session.id, status: SessionStatus.ACTIVE },
      data: { lastSeenAt: now },
    });
  }

  return {
    sessionId: session.id,
    user: {
      id: session.user.id,
      email: session.user.email,
      displayName: session.user.displayName,
    },
    commerce: {
      id: session.commerce.id,
      name: session.commerce.name,
      slug: session.commerce.slug,
    },
    membership: {
      id: session.membership.id,
      role: session.membership.role,
    },
    expiresAt: session.expiresAt,
  };
}

export async function revokeSession(token: string): Promise<void> {
  if (!token || token.length > 128) return;

  await prisma.$transaction(async (tx) => {
    const existing = await tx.session.findFirst({
      where: { tokenHash: hashSessionToken(token), status: SessionStatus.ACTIVE },
      select: { id: true, userId: true, commerceId: true },
    });
    if (!existing) return;

    await tx.session.updateMany({
      where: { id: existing.id, status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.REVOKED, revokedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        commerceId: existing.commerceId,
        actorId: existing.userId,
        action: "auth.session.revoke",
        entityType: "session",
        entityId: existing.id,
        metadata: { reason: "user_logout" },
      },
    });
  });
}
