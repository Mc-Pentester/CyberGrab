import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { afterEach } from "node:test";
import { openCommerceDatabase } from "../../src/offline/database";
import { enqueueLocalMutation, getLocalRecord, listOutboxJobs } from "../../src/offline/outbox";
import { applyProductPullPage, cacheProductSnapshots, getProductCursor, resolveProductConflict } from "../../src/offline/product-cache";
import type { ServerChange } from "../../src/sync/protocol";

const opened: IDBDatabase[] = [];
const commerceIds: string[] = [];
async function setup() {
  const commerceId = randomUUID(); commerceIds.push(commerceId);
  const db = await openCommerceDatabase(commerceId); opened.push(db);
  return { db, commerceId };
}
afterEach(async () => {
  for (const db of opened) db.close();
  for (const commerceId of commerceIds) await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("cybergrab-local-v1:" + encodeURIComponent(commerceId));
    request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
  });
  opened.length = 0; commerceIds.length = 0;
});

function change(id: string, version: number, name: string): ServerChange {
  return { changeCursor: "cursor-" + version, entity: "product", entityId: id, serverVersion: version, deleted: false,
    data: { id, name, price: "10.00", currencyCode: "USD", status: "ACTIVE" } };
}

test("applique les changements pull et le curseur dans le même stockage local", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-a", 1, "Produit distant")], "signed-cursor-1");
  assert.equal((await getLocalRecord(db, "product", "product-a"))?.serverVersion, 1);
  assert.equal(await getProductCursor(db), "signed-cursor-1");
});

test("préserve une fiche locale sale et bloque sa file après un conflit distant", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-b", 1, "Base")], "cursor-1");
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: "product-b", operation: "update", baseVersion: 1,
    expectedLocalVersion: 1, payload: { name: "Modification locale" } });
  await applyProductPullPage(db, commerceId, [change("product-b", 2, "Modification distante")], "cursor-2");
  const record = await getLocalRecord(db, "product", "product-b");
  assert.equal((record?.data as { name: string }).name, "Modification locale");
  assert.equal((await listOutboxJobs(db))[0]?.status, "conflict");
  assert.equal(await getProductCursor(db), "cursor-2");
});

test("ne transforme pas en conflit un changement déjà acquitté par cet appareil", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-c", 1, "Base")], "cursor-1");
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: "product-c", operation: "update", baseVersion: 1,
    expectedLocalVersion: 1, payload: { name: "Modification locale" } });
  await applyProductPullPage(db, commerceId, [change("product-c", 1, "Changement déjà acquitté")], "cursor-2");
  assert.equal((await listOutboxJobs(db))[0]?.status, "pending");
  assert.equal((await getLocalRecord(db, "product", "product-c"))?.serverVersion, 1);
});


test("résout un conflit en acceptant explicitement la version serveur", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-d", 1, "Base")], "cursor-1");
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: "product-d", operation: "update", baseVersion: 1,
    expectedLocalVersion: 1, payload: { name: "Version locale" } });
  await applyProductPullPage(db, commerceId, [change("product-d", 2, "Version serveur")], "cursor-2");
  await resolveProductConflict(db, commerceId, "product-d", { ...change("product-d", 2, "Version serveur").data as object, serverVersion: 2 }, "server");
  assert.equal((await getLocalRecord(db, "product", "product-d"))?.dirty, false);
  assert.equal(((await getLocalRecord(db, "product", "product-d"))?.data as { name: string }).name, "Version serveur");
  assert.equal((await listOutboxJobs(db)).length, 0);
});

test("résout un conflit en rebasant explicitement la version locale", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-e", 1, "Base")], "cursor-1");
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: "product-e", operation: "update", baseVersion: 1,
    expectedLocalVersion: 1, payload: { name: "Version locale" } });
  await applyProductPullPage(db, commerceId, [change("product-e", 2, "Version serveur")], "cursor-2");
  const before = (await listOutboxJobs(db))[0]!;
  await resolveProductConflict(db, commerceId, "product-e", { ...change("product-e", 2, "Version serveur").data as object, serverVersion: 2 }, "local");
  const after = (await listOutboxJobs(db))[0]!;
  assert.equal(after.status, "pending");
  assert.equal(after.baseVersion, 2);
  assert.notEqual(after.idempotencyKey, before.idempotencyKey);
  assert.equal(((await getLocalRecord(db, "product", "product-e"))?.data as { name: string }).name, "Version locale");
});

test("marque indisponible un produit supprimé du catalogue distant", async () => {
  const { db, commerceId } = await setup();
  const product = (id: string, serverVersion = 1) => ({ id, name: id, price: "10.00", currencyCode: "HTG",
    unit: "unité", status: "ACTIVE", serverVersion, version: serverVersion, updatedAt: new Date().toISOString() });
  await cacheProductSnapshots(db, commerceId, [product("still-active"), product("removed")]);
  await cacheProductSnapshots(db, commerceId, [product("still-active", 2)]);
  const removed = await getLocalRecord(db, "product", "removed");
  assert.equal(removed?.deleted, true);
  assert.equal(removed?.dirty, false);
  assert.equal((await getLocalRecord(db, "product", "still-active"))?.serverVersion, 2);
});

test("conserve la modification locale mais bloque sa mutation si le produit a été supprimé à distance", async () => {
  const { db, commerceId } = await setup();
  const product = { id: "removed-during-edit", name: "Produit", price: "10.00", currencyCode: "HTG",
    unit: "unité", status: "ACTIVE", serverVersion: 1, version: 1, updatedAt: new Date().toISOString() };
  await cacheProductSnapshots(db, commerceId, [product]);
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: product.id, operation: "update",
    baseVersion: 1, expectedLocalVersion: 1, payload: { ...product, name: "Nom local" } });
  await cacheProductSnapshots(db, commerceId, []);
  const local = await getLocalRecord(db, "product", product.id);
  assert.equal(local?.deleted, true);
  assert.equal((local?.data as { name: string }).name, "Nom local");
  assert.equal((await listOutboxJobs(db))[0]?.status, "conflict");
});

test("préserve une création locale non synchronisée lors de la réconciliation du catalogue", async () => {
  const { db, commerceId } = await setup();
  await enqueueLocalMutation(db, commerceId, {
    entity: "product",
    entityId: "offline-created-product",
    operation: "create",
    baseVersion: 0,
    payload: { name: "Produit créé hors ligne", price: "12.00", currencyCode: "HTG", status: "ACTIVE" },
  });

  const before = await getLocalRecord(db, "product", "offline-created-product");
  assert.equal(before?.serverVersion, null);
  assert.equal(before?.dirty, true);

  await cacheProductSnapshots(db, commerceId, []);

  const after = await getLocalRecord(db, "product", "offline-created-product");
  const jobs = await listOutboxJobs(db);
  assert.equal(after?.deleted, false);
  assert.equal(after?.dirty, true);
  assert.equal((after?.data as { name: string }).name, "Produit créé hors ligne");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.operation, "create");
  assert.equal(jobs[0]?.status, "pending");
});
