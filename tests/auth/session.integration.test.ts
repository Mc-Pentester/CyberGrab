import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { SessionStatus } from "@prisma/client";
import { createSession, hashSessionToken, resolveSession, revokeSession } from "../../src/auth/session";
import { prisma } from "../../src/server/prisma";

const suffix = randomUUID();
const createdCommerceIds: string[] = [];
const createdUserIds: string[] = [];

async function createCommerce(name: string, slug: string) {
  const commerce = await prisma.commerce.create({ data: { name, slug: `${slug}-${suffix}` } });
  createdCommerceIds.push(commerce.id);
  return commerce;
}

async function createUser(email: string) {
  const user = await prisma.user.create({
    data: {
      email: `${suffix}-${email}`,
      passwordHash: "test-only-not-a-real-password-hash",
      displayName: "Session Integration Test",
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createMembership(commerceId: string, userId: string) {
  return prisma.membership.create({
    data: { commerceId, userId, role: "OWNER" },
  });
}

after(async () => {
  if (createdCommerceIds.length) {
    await prisma.commerce.deleteMany({ where: { id: { in: createdCommerceIds } } });
  }
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

test("crée, résout et révoque une session liée au bon commerce et membership", async () => {
  const commerceA = await createCommerce("Commerce A", "session-a");
  const commerceB = await createCommerce("Commerce B", "session-b");
  const user = await createUser("owner@example.test");
  const membershipA = await createMembership(commerceA.id, user.id);
  const membershipB = await createMembership(commerceB.id, user.id);

  const created = await createSession({
    userId: user.id,
    commerceId: commerceA.id,
    membershipId: membershipA.id,
  });

  assert.equal(created.token.length, 43);
  const stored = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(created.token) },
  });
  assert.ok(stored);
  assert.notEqual(stored.tokenHash, created.token);
  assert.equal(stored.userId, user.id);
  assert.equal(stored.commerceId, commerceA.id);
  assert.equal(stored.membershipId, membershipA.id);
  assert.equal(stored.status, SessionStatus.ACTIVE);

  const resolved = await resolveSession(created.token);
  assert.ok(resolved);
  const createdAudit = await prisma.auditLog.findFirst({
    where: { commerceId: commerceA.id, action: "auth.session.create", entityId: stored?.id },
  });
  assert.equal(createdAudit?.actorId, user.id);
  assert.equal(resolved.user.id, user.id);
  assert.equal(resolved.commerce.id, commerceA.id);
  assert.equal(resolved.commerce.slug, commerceA.slug);
  assert.equal(resolved.membership.id, membershipA.id);
  assert.equal(resolved.membership.role, "OWNER");
  assert.notEqual(resolved.commerce.id, commerceB.id);
  assert.notEqual(resolved.membership.id, membershipB.id);

  await revokeSession(created.token);
  assert.equal(await resolveSession(created.token), null);
  const revoked = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(created.token) },
  });
  assert.equal(revoked?.status, SessionStatus.REVOKED);
  assert.ok(revoked?.revokedAt);
  const revokedAudit = await prisma.auditLog.findFirst({
    where: { commerceId: commerceA.id, action: "auth.session.revoke", entityId: stored?.id },
  });
  assert.equal(revokedAudit?.actorId, user.id);
});

test("révoque une session lorsque le membership est désactivé", async () => {
  const commerce = await createCommerce("Membership disabled", "membership-disabled");
  const user = await createUser("membership@example.test");
  const membership = await createMembership(commerce.id, user.id);
  const session = await createSession({ userId: user.id, commerceId: commerce.id, membershipId: membership.id });

  await prisma.membership.update({ where: { id: membership.id }, data: { active: false } });
  assert.equal(await resolveSession(session.token), null);
  const stored = await prisma.session.findUnique({ where: { tokenHash: hashSessionToken(session.token) } });
  assert.equal(stored?.status, SessionStatus.REVOKED);
});

test("révoque une session lorsque le commerce est suspendu", async () => {
  const commerce = await createCommerce("Suspended commerce", "commerce-suspended");
  const user = await createUser("suspended@example.test");
  const membership = await createMembership(commerce.id, user.id);
  const session = await createSession({ userId: user.id, commerceId: commerce.id, membershipId: membership.id });

  await prisma.commerce.update({ where: { id: commerce.id }, data: { status: "SUSPENDED" } });
  assert.equal(await resolveSession(session.token), null);
  const stored = await prisma.session.findUnique({ where: { tokenHash: hashSessionToken(session.token) } });
  assert.equal(stored?.status, SessionStatus.REVOKED);
});

test("refuse une session d'un utilisateur désactivé", async () => {
  const commerce = await createCommerce("Disabled user commerce", "user-disabled");
  const user = await createUser("disabled@example.test");
  const membership = await createMembership(commerce.id, user.id);
  const session = await createSession({ userId: user.id, commerceId: commerce.id, membershipId: membership.id });

  await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
  assert.equal(await resolveSession(session.token), null);
  const stored = await prisma.session.findUnique({ where: { tokenHash: hashSessionToken(session.token) } });
  assert.equal(stored?.status, SessionStatus.REVOKED);
});

test("marque une session expirée et refuse son jeton", async () => {
  const commerce = await createCommerce("Expired session commerce", "session-expired");
  const user = await createUser("expired@example.test");
  const membership = await createMembership(commerce.id, user.id);
  const session = await createSession({ userId: user.id, commerceId: commerce.id, membershipId: membership.id });

  await prisma.session.update({
    where: { tokenHash: hashSessionToken(session.token) },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });
  assert.equal(await resolveSession(session.token), null);
  const stored = await prisma.session.findUnique({ where: { tokenHash: hashSessionToken(session.token) } });
  assert.equal(stored?.status, SessionStatus.EXPIRED);
});
