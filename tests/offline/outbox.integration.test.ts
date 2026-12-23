import "fake-indexeddb/auto";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  acknowledgeOutboxJob,
  claimNextOutboxJob,
  enqueueLocalMutation,
  getLocalRecord,
  listOutboxJobs,
  markOutboxJobConflict,
} from "../../src/offline/outbox";
import { openCommerceDatabase } from "../../src/offline/database";

const openDatabases: IDBDatabase[] = [];
const commerceIds: string[] = [];

async function createDatabase(): Promise<{ db: IDBDatabase; commerceId: string }> {
  const commerceId = `test-${randomUUID()}`;
  commerceIds.push(commerceId);
  const db = await openCommerceDatabase(commerceId);
  openDatabases.push(db);
  return { db, commerceId };
}

beforeEach(() => {
  openDatabases.length = 0;
  commerceIds.length = 0;
});

afterEach(async () => {
  for (const db of openDatabases) db.close();
  await Promise.all(commerceIds.map((commerceId) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(`cybergrab-local-v1:${encodeURIComponent(commerceId)}`);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Suppression IndexedDB bloquée."));
  })));
});

describe("Outbox IndexedDB — intégration", () => {
  it("écrit la donnée locale et son job dans la même transaction", async () => {
    const { db, commerceId } = await createDatabase();
    const job = await enqueueLocalMutation(db, commerceId, {
      entity: "customer",
      entityId: "customer-1",
      operation: "create",
      payload: { name: "Client test" },
      baseVersion: 0,
    });

    assert.equal((await getLocalRecord(db, "customer", "customer-1"))?.dirty, true);
    assert.equal((await listOutboxJobs(db)).length, 1);
    assert.equal(job.status, "pending");
    assert.equal(job.leaseToken, null);
  });

  it("refuse les entités non autorisées même si le typage est contourné", async () => {
    const { db, commerceId } = await createDatabase();
    await assert.rejects(
      enqueueLocalMutation(db, commerceId, {
        entity: "payment",
        entityId: "payment-1",
        operation: "create",
        payload: { amount: 100 },
      } as never),
      /entité n'est pas autorisée/,
    );
    assert.equal((await listOutboxJobs(db)).length, 0);
  });

  it("annule la mutation locale si une clé d'idempotence existe déjà", async () => {
    const { db, commerceId } = await createDatabase();
    await enqueueLocalMutation(db, commerceId, {
      entity: "customer",
      entityId: "customer-1",
      operation: "create",
      payload: { name: "Premier" },
      idempotencyKey: "same-key",
    });

    await assert.rejects(
      enqueueLocalMutation(db, commerceId, {
        entity: "product",
        entityId: "product-1",
        operation: "create",
        payload: { name: "Second" },
        idempotencyKey: "same-key",
      }),
    );
    assert.equal(await getLocalRecord(db, "product", "product-1"), undefined);
    assert.equal((await listOutboxJobs(db)).length, 1);
  });

  it("refuse l'acquittement d'un ancien worker après expiration et reprise du bail", async () => {
    const { db, commerceId } = await createDatabase();
    await enqueueLocalMutation(db, commerceId, {
      entity: "customer",
      entityId: "customer-1",
      operation: "create",
      payload: { name: "Client" },
      baseVersion: 0,
    });

    const baseNow = Date.now();
    const firstClaim = await claimNextOutboxJob(db, baseNow, 100);
    assert.ok(firstClaim?.leaseToken);
    await assert.rejects(
      acknowledgeOutboxJob(db, firstClaim.id, firstClaim.leaseToken, 1, baseNow + 101),
      /Bail expiré ou invalide/,
    );
    const secondClaim = await claimNextOutboxJob(db, baseNow + 101, 100);
    assert.ok(firstClaim?.leaseToken);
    assert.ok(secondClaim?.leaseToken);
    assert.notEqual(firstClaim.leaseToken, secondClaim.leaseToken);

    await assert.rejects(
      acknowledgeOutboxJob(db, firstClaim.id, firstClaim.leaseToken, 1, baseNow + 102),
      /Bail expiré ou invalide/,
    );
    await acknowledgeOutboxJob(db, secondClaim.id, secondClaim.leaseToken, 1, baseNow + 102);
    assert.equal((await listOutboxJobs(db)).length, 0);
    assert.equal((await getLocalRecord(db, "customer", "customer-1"))?.dirty, false);
  });

  it("conserve une modification arrivée pendant le traitement et rebase sa version", async () => {
    const { db, commerceId } = await createDatabase();
    const first = await enqueueLocalMutation(db, commerceId, {
      entity: "customer",
      entityId: "customer-1",
      operation: "create",
      payload: { name: "Initial" },
      baseVersion: 0,
    });
    const claimNow = Date.now();
    const claim = await claimNextOutboxJob(db, claimNow);
    assert.equal(claim?.id, first.id);

    await enqueueLocalMutation(db, commerceId, {
      entity: "customer",
      entityId: "customer-1",
      operation: "update",
      payload: { name: "Modifié hors ligne" },
      baseVersion: 0,
      expectedLocalVersion: 1,
    });
    await acknowledgeOutboxJob(db, claim!.id, claim!.leaseToken!, 1, claimNow + 1);

    const remaining = await listOutboxJobs(db);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].baseVersion, 1);
    assert.equal((await getLocalRecord(db, "customer", "customer-1"))?.dirty, true);
  });

  it("conserve les conflits et bloque les opérations suivantes de la même entité", async () => {
    const { db, commerceId } = await createDatabase();
    const first = await enqueueLocalMutation(db, commerceId, {
      entity: "order",
      entityId: "order-1",
      operation: "create",
      payload: { total: 10 },
    });
    await enqueueLocalMutation(db, commerceId, {
      entity: "order",
      entityId: "order-1",
      operation: "update",
      payload: { total: 12 },
      expectedLocalVersion: 1,
    });

    const claim = await claimNextOutboxJob(db);
    assert.equal(claim?.id, first.id);
    await markOutboxJobConflict(db, claim!.id, claim!.leaseToken!, "Version distante modifiée");

    assert.equal(await claimNextOutboxJob(db), null);
    assert.equal((await listOutboxJobs(db))[0].status, "conflict");
    assert.equal((await listOutboxJobs(db)).length, 2);
  });

  it("retrouve les données et jobs après fermeture puis réouverture", async () => {
    const { db, commerceId } = await createDatabase();
    await enqueueLocalMutation(db, commerceId, {
      entity: "product",
      entityId: "product-1",
      operation: "create",
      payload: { name: "Produit persistant" },
    });
    db.close();

    const reopened = await openCommerceDatabase(commerceId);
    openDatabases.push(reopened);
    assert.equal((await getLocalRecord(reopened, "product", "product-1"))?.data &&
      ((await getLocalRecord(reopened, "product", "product-1"))?.data as { name: string }).name,
    "Produit persistant");
    assert.equal((await listOutboxJobs(reopened)).length, 1);
  });
});
