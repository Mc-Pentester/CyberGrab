import "server-only";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { applyProductMutation, listCommerceProducts, pullCommerceProductChanges, ProductSyncError } from "../../src/catalog/products";
import type { SyncMutation } from "../../src/sync/protocol";
import { prisma } from "../../src/server/prisma";

process.env.SYNC_CURSOR_SECRET = "catalogue-test-secret-with-at-least-32-bytes";
const suffix = randomUUID();
const commerceIds: string[] = [];
const userIds: string[] = [];
async function setup(label: string) {
  const commerce = await prisma.commerce.create({ data: { name: label, slug: "catalogue-" + suffix.slice(0, 8) + "-" + commerceIds.length } });
  commerceIds.push(commerce.id);
  const user = await prisma.user.create({ data: { email: suffix + "-" + label.replace(/\s/g, "") + "@example.test", displayName: label, passwordHash: "not-used-in-this-test" } });
  userIds.push(user.id);
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: user.id, role: "OWNER" } });
  return { userId: user.id, commerceId: commerce.id, membershipId: membership.id };
}
function createMutation(id: string, key: string): SyncMutation {
  return { idempotencyKey: key, entity: "product", entityId: id, operation: "create", baseVersion: 0, localVersion: 1,
    payload: { name: "Café", description: null, category: "Boissons", sku: "CAF-01", barcode: null, kind: "GOODS", unit: "sac", price: "12.50", currencyCode: "HTG", trackInventory: true, status: "ACTIVE" } };
}
after(async () => {
  if (commerceIds.length) await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test("crée un produit, déduplique le rejeu et publie un changement pull", async () => {
  const actor = await setup("Catalogue propriétaire");
  const mutation = createMutation(randomUUID(), randomUUID());
  const first = await applyProductMutation(actor, "device-a", mutation);
  assert.equal(first.status, "applied");
  assert.equal(first.serverVersion, 1);
  const replay = await applyProductMutation(actor, "device-a", mutation);
  assert.equal(replay.status, "duplicate");
  const pulled = await pullCommerceProductChanges(actor, null, 20);
  assert.equal(pulled.changes.length, 1);
  assert.equal(pulled.changes[0]?.entityId, mutation.entityId);
  assert.equal((pulled.changes[0]?.data as { price: string }).price, "12.50");
  assert.equal(pulled.hasMore, false);
});

test("refuse la réutilisation d’une clé avec un payload différent et détecte les conflits de version", async () => {
  const actor = await setup("Catalogue conflits");
  const mutation = createMutation(randomUUID(), randomUUID());
  await applyProductMutation(actor, "device-a", mutation);
  const changedKey = { ...mutation, payload: { ...(mutation.payload as Record<string, string | boolean | null>), name: "Autre nom" } };
  await assert.rejects(applyProductMutation(actor, "device-a", changedKey), (error: unknown) => error instanceof ProductSyncError && error.code === "CONFLICT");
  const update: SyncMutation = { ...mutation, idempotencyKey: randomUUID(), operation: "update", baseVersion: 0, localVersion: 2,
    payload: { ...(mutation.payload as Record<string, string | boolean | null>), name: "Modification" } };
  const conflict = await applyProductMutation(actor, "device-a", update);
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.serverVersion, 1);
});

test("les curseurs de synchronisation sont signés et cloisonnés par commerce", async () => {
  const first = await setup("Catalogue A");
  const second = await setup("Catalogue B");
  const cursor = (await pullCommerceProductChanges(second, null)).nextCursor;
  await assert.rejects(pullCommerceProductChanges(first, cursor), /Curseur de synchronisation invalide/);
  await assert.rejects(pullCommerceProductChanges(first, "999.invalid"), /Curseur de synchronisation invalide/);
});

test("refuse la synchronisation pour un rôle sans droit de lecture catalogue", async () => {
  const actor = await setup("Catalogue employé");
  await prisma.membership.update({ where: { id: actor.membershipId }, data: { role: "STAFF" } });
  await assert.rejects(pullCommerceProductChanges(actor, null), (error: unknown) => error instanceof ProductSyncError && error.code === "FORBIDDEN");
});


test("versionne les modifications et conserve les produits archivés", async () => {
  const actor = await setup("Catalogue archivage");
  const create = createMutation(randomUUID(), randomUUID());
  await applyProductMutation(actor, "device-a", create);
  const base = create.payload as Record<string, string | boolean | null>;
  const update: SyncMutation = { ...create, idempotencyKey: randomUUID(), operation: "update", baseVersion: 1, localVersion: 2,
    payload: { ...base, price: "13.00" } };
  const updated = await applyProductMutation(actor, "device-a", update);
  assert.equal(updated.serverVersion, 2);
  const archive: SyncMutation = { ...update, idempotencyKey: randomUUID(), baseVersion: 2, localVersion: 3,
    payload: { ...base, price: "13.00", status: "ARCHIVED" } };
  const archived = await applyProductMutation(actor, "device-a", archive);
  assert.equal(archived.serverVersion, 3);
  const products = await listCommerceProducts(actor);
  assert.equal(products.length, 1);
  assert.equal(products[0]?.status, "ARCHIVED");
  const changes = await pullCommerceProductChanges(actor, null, 20);
  assert.deepEqual(changes.changes.map((item) => item.serverVersion), [1, 2, 3]);
});
