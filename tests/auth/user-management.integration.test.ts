import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { SessionStatus } from "@prisma/client";
import { hashPassword } from "../../src/auth/password";
import { createCommerceUser, updateCommerceMembership, UserManagementError } from "../../src/auth/user-management";
import { createSession, hashSessionToken } from "../../src/auth/session";
import { prisma } from "../../src/server/prisma";

const suffix = randomUUID();
const commerceIds: string[] = [];
const userIds: string[] = [];

async function makeCommerce(name: string) {
  const commerce = await prisma.commerce.create({
    data: { name, slug: "users-" + suffix.slice(0, 8) + "-" + commerceIds.length },
  });
  commerceIds.push(commerce.id);
  return commerce;
}

async function makeUser(email: string) {
  const user = await prisma.user.create({
    data: {
      email: suffix + "-" + email,
      displayName: "User management test",
      passwordHash: await hashPassword("Initial-Password-42"),
    },
  });
  userIds.push(user.id);
  return user;
}

after(async () => {
  if (commerceIds.length) await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test("crée un compte, isole les adhésions par commerce et révoque la session lors de la désactivation", async () => {
  const commerce = await makeCommerce("User management commerce");
  const otherCommerce = await makeCommerce("Other tenant");
  const owner = await makeUser("owner@example.test");
  const ownerMembership = await prisma.membership.create({
    data: { commerceId: commerce.id, userId: owner.id, role: "OWNER" },
  });
  const actor = { userId: owner.id, commerceId: commerce.id, membershipId: ownerMembership.id };

  const created = await createCommerceUser(actor, {
    email: suffix + "-new-staff@example.test",
    displayName: "New Staff",
    password: "Temporary-Password-42",
    role: "STAFF",
  });
  assert.equal(created.role, "STAFF");
  assert.equal(created.active, true);

  const storedUser = await prisma.user.findUnique({ where: { id: created.userId } });
  assert.ok(storedUser);
  assert.notEqual(storedUser.passwordHash, "Temporary-Password-42");
  assert.match(storedUser.passwordHash, /^\$argon2id\$/);
  userIds.push(created.userId);

  const staffSession = await createSession({
    userId: created.userId,
    commerceId: commerce.id,
    membershipId: created.membershipId,
  });

  const foreignUser = await makeUser("foreign@example.test");
  const foreignMembership = await prisma.membership.create({
    data: { commerceId: otherCommerce.id, userId: foreignUser.id, role: "STAFF" },
  });

  await assert.rejects(
    updateCommerceMembership(actor, foreignMembership.id, { active: false }),
    (error: unknown) => error instanceof UserManagementError && error.code === "NOT_FOUND",
  );

  await updateCommerceMembership(actor, created.membershipId, { active: false });
  const revoked = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(staffSession.token) },
  });
  assert.equal(revoked?.status, SessionStatus.REVOKED);
});

test("refuse les rôles élevés à un administrateur et empêche l'auto-modification", async () => {
  const commerce = await makeCommerce("Role restrictions");
  const admin = await makeUser("admin@example.test");
  const adminMembership = await prisma.membership.create({
    data: { commerceId: commerce.id, userId: admin.id, role: "ADMIN" },
  });
  const actor = { userId: admin.id, commerceId: commerce.id, membershipId: adminMembership.id };

  await assert.rejects(
    createCommerceUser(actor, {
      email: suffix + "-forbidden@example.test",
      displayName: "Forbidden Admin",
      password: "Temporary-Password-42",
      role: "ADMIN",
    }),
    (error: unknown) => error instanceof UserManagementError && error.code === "FORBIDDEN",
  );

  await assert.rejects(
    updateCommerceMembership(actor, adminMembership.id, { active: false }),
    (error: unknown) => error instanceof UserManagementError && error.code === "FORBIDDEN",
  );
});

test("refuse de réactiver une adhésion si le compte global est désactivé", async () => {
  const commerce = await makeCommerce("Disabled global user");
  const owner = await makeUser("disabled-owner@example.test");
  const ownerMembership = await prisma.membership.create({
    data: { commerceId: commerce.id, userId: owner.id, role: "OWNER" },
  });
  const target = await makeUser("disabled-target@example.test");
  const targetMembership = await prisma.membership.create({
    data: { commerceId: commerce.id, userId: target.id, role: "STAFF", active: false },
  });
  await prisma.user.update({ where: { id: target.id }, data: { disabledAt: new Date() } });

  await assert.rejects(
    updateCommerceMembership(
      { userId: owner.id, commerceId: commerce.id, membershipId: ownerMembership.id },
      targetMembership.id,
      { active: true },
    ),
    (error: unknown) => error instanceof UserManagementError && error.code === "CONFLICT",
  );
});
