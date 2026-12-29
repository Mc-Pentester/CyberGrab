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
import { cacheOrderSnapshots } from "../../src/offline/order-cache";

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

  it("permet au worker cuisine de réclamer uniquement ses propres mutations", async () => {
    const { db, commerceId } = await createDatabase();
    await cacheOrderSnapshots(db, commerceId, [
      {
        id: "order-regular",
        version: 1,
        updatedAt: new Date().toISOString(),
        lines: [],
      },
      {
        id: "order-kitchen",
        version: 1,
        updatedAt: new Date().toISOString(),
        lines: [{ id: "line-1", kitchenStatus: "NEW", kitchenVersion: 1 }],
      },
    ]);
    const regularOrder = await enqueueLocalMutation(db, commerceId, {
      entity: "order",
      entityId: "order-regular",
      operation: "update",
      payload: { status: "IN_PREPARATION" },
      baseVersion: 1,
    });
    const kitchenOrder = await enqueueLocalMutation(db, commerceId, {
      entity: "order",
      entityId: "order-kitchen",
      operation: "update",
      payload: { kitchenLineId: "line-1", kitchenStatus: "ACCEPTED" },
      baseVersion: 1,
    });
    const isKitchenJob = (job: { payload: unknown }) => {
      const payload = job.payload;
      return !!payload && typeof payload === "object" && !Array.isArray(payload) &&
        typeof (payload as Record<string, unknown>).kitchenLineId === "string";
    };

    const claimed = await claimNextOutboxJob(db, Date.now(), 30_000, "order", isKitchenJob);
    assert.equal(claimed?.id, kitchenOrder.id);
    const remaining = await listOutboxJobs(db);
    assert.equal(remaining.find((job) => job.id === regularOrder.id)?.status, "pending");
  });

  it("synchronise plusieurs étapes cuisine hors ligne sur la même commande sans conflit de version", async () => {
    const { db, commerceId } = await createDatabase();
    await cacheOrderSnapshots(db, commerceId, [{
      id: "order-kitchen-sequence",
      version: 5,
      updatedAt: new Date().toISOString(),
      lines: [{ id: "line-kitchen-1", kitchenStatus: "NEW", kitchenVersion: 1 }],
    }]);
    const stages = [
      { kitchenStatus: "ACCEPTED", kitchenVersion: 2 },
      { kitchenStatus: "PREPARING", kitchenVersion: 3 },
      { kitchenStatus: "READY", kitchenVersion: 4 },
    ] as const;
    const jobs = [];
    for (let index = 0; index < stages.length; index += 1) {
      const stage = stages[index]!;
      jobs.push(await enqueueLocalMutation(db, commerceId, {
        entity: "order",
        entityId: "order-kitchen-sequence",
        operation: "update",
        baseVersion: 5,
        expectedLocalVersion: 5 + index,
        payload: {
          lines: [{ id: "line-kitchen-1", ...stage }],
          kitchenLineId: "line-kitchen-1",
          kitchenStatus: stage.kitchenStatus,
        },
      }));
    }

    const isKitchenJob = (job: { payload: unknown }) => {
      const payload = job.payload;
      return !!payload && typeof payload === "object" && !Array.isArray(payload) &&
        typeof (payload as Record<string, unknown>).kitchenLineId === "string";
    };
    assert.deepEqual(jobs.map((job) => job.baseVersion), [5, 5, 5]);
    const syncStart = Date.now();
    for (let index = 0; index < jobs.length; index += 1) {
      const claimed = await claimNextOutboxJob(db, syncStart + index * 2, 30_000, "order", isKitchenJob);
      assert.equal(claimed?.id, jobs[index]?.id);
      assert.equal(claimed?.baseVersion, 5 + index);
      await acknowledgeOutboxJob(db, claimed!.id, claimed!.leaseToken!, 6 + index, syncStart + index * 2 + 1);
    }

    assert.deepEqual(await listOutboxJobs(db), []);
    const record = await getLocalRecord(db, "order", "order-kitchen-sequence");
    assert.equal(record?.version, 8);
    assert.equal(record?.serverVersion, 8);
    assert.equal(record?.dirty, false);
    assert.deepEqual((record?.data as { lines: Array<{ kitchenStatus: string; kitchenVersion: number }> }).lines, [
      { id: "line-kitchen-1", kitchenStatus: "READY", kitchenVersion: 4 },
    ]);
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
  it("synchronise une salle créée puis modifiée plusieurs fois hors ligne sans conflit de version", async () => {
    const { db, commerceId } = await createDatabase();
    const entityId = "dining-area-offline-1";

    const created = await enqueueLocalMutation(db, commerceId, {
      entity: "dining-area",
      entityId,
      operation: "create",
      payload: { name: "Terrasse" },
      baseVersion: 0,
    });
    const firstUpdate = await enqueueLocalMutation(db, commerceId, {
      entity: "dining-area",
      entityId,
      operation: "update",
      payload: { name: "Terrasse couverte" },
      baseVersion: 0,
      expectedLocalVersion: 1,
    });
    const secondUpdate = await enqueueLocalMutation(db, commerceId, {
      entity: "dining-area",
      entityId,
      operation: "update",
      payload: { name: "Terrasse principale" },
      baseVersion: 0,
      expectedLocalVersion: 2,
    });

    assert.deepEqual(
      [created.baseVersion, firstUpdate.baseVersion, secondUpdate.baseVersion],
      [0, 0, 0],
      "les mutations en attente doivent conserver la baseVersion initiale",
    );

    const syncStart = Date.now();
    const createClaim = await claimNextOutboxJob(db, syncStart, 10_000);
    assert.equal(createClaim?.id, created.id);
    assert.equal(createClaim?.operation, "create");
    await acknowledgeOutboxJob(db, createClaim!.id, createClaim!.leaseToken!, 1, syncStart + 1);

    let remaining = await listOutboxJobs(db);
    assert.equal(remaining.length, 2);
    assert.deepEqual(remaining.map((job) => job.baseVersion), [1, 1]);

    const firstUpdateClaim = await claimNextOutboxJob(db, syncStart + 2, 10_000);
    assert.equal(firstUpdateClaim?.id, firstUpdate.id);
    assert.equal(firstUpdateClaim?.baseVersion, 1);
    await acknowledgeOutboxJob(db, firstUpdateClaim!.id, firstUpdateClaim!.leaseToken!, 2, syncStart + 3);

    remaining = await listOutboxJobs(db);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, secondUpdate.id);
    assert.equal(remaining[0].baseVersion, 2);

    const secondUpdateClaim = await claimNextOutboxJob(db, syncStart + 4, 10_000);
    assert.equal(secondUpdateClaim?.id, secondUpdate.id);
    assert.equal(secondUpdateClaim?.baseVersion, 2);
    await acknowledgeOutboxJob(db, secondUpdateClaim!.id, secondUpdateClaim!.leaseToken!, 3, syncStart + 5);

    assert.deepEqual(await listOutboxJobs(db), []);
    const finalRecord = await getLocalRecord(db, "dining-area", entityId);
    assert.equal(finalRecord?.serverVersion, 3);
    assert.equal(finalRecord?.version, 3);
    assert.equal(finalRecord?.dirty, false);
    assert.deepEqual(finalRecord?.data, { name: "Terrasse principale" });
  });
});
