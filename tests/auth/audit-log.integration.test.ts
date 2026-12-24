import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { listCommerceAuditLogs, AuditLogAccessError } from "../../src/audit/audit-log";
import { hashPassword } from "../../src/auth/password";
import { prisma } from "../../src/server/prisma";

const suffix = randomUUID();
const commerceIds: string[] = [];
const userIds: string[] = [];

async function makeCommerce(label: string) {
  const commerce = await prisma.commerce.create({
    data: { name: label, slug: "audit-" + suffix.slice(0, 8) + "-" + commerceIds.length },
  });
  commerceIds.push(commerce.id);
  return commerce;
}
async function makeUser(label: string) {
  const user = await prisma.user.create({
    data: { email: suffix + "-" + label + "@example.test", displayName: label, passwordHash: await hashPassword("Audit-Test-Password-42") },
  });
  userIds.push(user.id);
  return user;
}
after(async () => {
  if (commerceIds.length) await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test("limite le journal au commerce courant et masque les champs sensibles", async () => {
  const commerce = await makeCommerce("Audit tenant A");
  const otherCommerce = await makeCommerce("Audit tenant B");
  const owner = await makeUser("audit-owner");
  const otherOwner = await makeUser("audit-other");
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: owner.id, role: "OWNER" } });
  await prisma.membership.create({ data: { commerceId: otherCommerce.id, userId: otherOwner.id, role: "OWNER" } });

  await prisma.auditLog.create({
    data: {
      commerceId: commerce.id,
      actorId: owner.id,
      action: "user.membership.create",
      entityType: "membership",
      entityId: "member-a",
      metadata: { role: "STAFF", email: "staff@example.test", passwordHash: "must-not-leak", accessToken: "must-not-leak" },
    },
  });
  await prisma.auditLog.create({
    data: { commerceId: otherCommerce.id, actorId: otherOwner.id, action: "foreign.event", entityType: "user" },
  });

  const result = await listCommerceAuditLogs(
    { userId: owner.id, commerceId: commerce.id, membershipId: membership.id },
    { search: "membership", page: 1, pageSize: 10 },
  );
  assert.equal(result.total, 1);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0]?.action, "user.membership.create");
  assert.deepEqual(result.entries[0]?.metadata, { role: "STAFF", email: "staff@example.test" });
  assert.equal(JSON.stringify(result).includes("must-not-leak"), false);
});

test("refuse l’accès au journal aux rôles sans permission", async () => {
  const commerce = await makeCommerce("Audit restricted");
  const manager = await makeUser("audit-manager");
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: manager.id, role: "MANAGER" } });
  await assert.rejects(
    listCommerceAuditLogs({ userId: manager.id, commerceId: commerce.id, membershipId: membership.id }),
    (error: unknown) => error instanceof AuditLogAccessError && error.code === "FORBIDDEN",
  );
});

test("refuse une adhésion étrangère même avec un commerceId différent", async () => {
  const commerce = await makeCommerce("Audit mismatch");
  const user = await makeUser("audit-mismatch");
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: user.id, role: "OWNER" } });
  await assert.rejects(
    listCommerceAuditLogs({ userId: user.id, commerceId: commerce.id + "-other", membershipId: membership.id }),
    (error: unknown) => error instanceof AuditLogAccessError && error.code === "FORBIDDEN",
  );
});
