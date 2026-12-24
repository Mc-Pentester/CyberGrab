import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { afterEach } from "node:test";
import { openCommerceDatabase } from "../../src/offline/database";
import { enqueueLocalMutation, getLocalRecord, listOutboxJobs } from "../../src/offline/outbox";
import { applyProductPullPage, getProductCursor } from "../../src/offline/product-cache";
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

test("ne transforme pas en conflit le changement serveur déjà acquitté par cet appareil", async () => {
  const { db, commerceId } = await setup();
  await applyProductPullPage(db, commerceId, [change("product-c", 1, "Base")], "cursor-1");
  await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: "product-c", operation: "update", baseVersion: 1,
    expectedLocalVersion: 1, payload: { name: "Modification locale" } });
  const jobs = await listOutboxJobs(db);
  const transaction = db.transaction("records", "readwrite");
  const record = await new Promise<{ id: string; commerceId: string; entity: "product"; version: number; serverVersion: number; updatedAt: string; dirty: boolean; data: { name: string } }>((resolve, reject) => {
    const request = transaction.objectStore("records").get(["product", "product-c"]);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  transaction.objectStore("records").put({ ...record, serverVersion: 2 });
  await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); });
  await applyProductPullPage(db, commerceId, [change("product-c", 2, "Même changement acquitté")], "cursor-2");
  assert.equal((await listOutboxJobs(db))[0]?.status, jobs[0]?.status);
});
