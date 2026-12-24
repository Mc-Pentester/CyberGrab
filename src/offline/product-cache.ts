import type { LocalRecord, JsonValue } from "./types";
import { META_STORE, OUTBOX_STORE, RECORDS_STORE, type CommerceDatabase, requestResult, transactionDone } from "./database";
import type { ServerChange } from "../sync/protocol";

export async function getOrCreateDeviceId(db: CommerceDatabase): Promise<string> {
  const tx = db.transaction(META_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(META_STORE);
  const current = await requestResult<{ key: string; value: string } | undefined>(store.get("device-id"));
  if (current?.value) { await done; return current.value; }
  if (!globalThis.crypto?.randomUUID) { tx.abort(); await done.catch(() => undefined); throw new Error("Un identifiant d’appareil sécurisé est indisponible."); }
  const value = globalThis.crypto.randomUUID();
  store.put({ key: "device-id", value });
  await done;
  return value;
}

export async function getProductCursor(db: CommerceDatabase): Promise<string | null> {
  const tx = db.transaction(META_STORE, "readonly");
  const done = transactionDone(tx);
  const item = await requestResult<{ key: string; value: string } | undefined>(tx.objectStore(META_STORE).get("product-cursor"));
  await done;
  return item?.value ?? null;
}

export async function cacheProductSnapshots(db: CommerceDatabase, commerceId: string, products: Record<string, unknown>[]): Promise<void> {
  // This endpoint returns the complete, authoritative set of non-deleted products.
  // Reconcile missing records as tombstones so stale offline catalogue entries cannot
  // remain selectable after a server-side deletion.
  const tx = db.transaction([RECORDS_STORE, OUTBOX_STORE], "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(RECORDS_STORE);
  const outbox = tx.objectStore(OUTBOX_STORE);
  type ProductSnapshot = Record<string, unknown> & { id: string; serverVersion: number; updatedAt?: unknown };
  const incoming = new Map<string, ProductSnapshot>();
  for (const product of products) {
    const id = product.id;
    const serverVersion = product.serverVersion;
    if (typeof id === "string" && typeof serverVersion === "number") {
      incoming.set(id, { ...product, id, serverVersion });
    }
  }
  const existing = await requestResult<LocalRecord[]>(store.index("by-entity").getAll("product"));
  const jobs = await requestResult<Array<{ id: string; entity: string; entityId: string; status: string; leaseUntil: number | null; leaseToken: string | null; lastError?: string }>>(outbox.getAll());
  for (const current of existing) {
    const remote = incoming.get(current.id);
    if (remote) continue;
    // A locally-created product has no server version yet; it is not absent remotely.
    if (current.serverVersion === null) continue;
    if (current.dirty) {
      for (const job of jobs) {
        if (job.entity === "product" && job.entityId === current.id && job.status !== "conflict") {
          outbox.put({ ...job, status: "conflict", leaseUntil: null, leaseToken: null,
            lastError: "Produit supprimé du catalogue distant pendant une modification locale." });
        }
      }
    }
    store.put({ ...current, dirty: current.dirty, deleted: true, updatedAt: new Date().toISOString() });
  }
  for (const product of incoming.values()) {
    const current = await requestResult<LocalRecord | undefined>(store.get(["product", product.id]));
    if (current?.dirty) continue;
    store.put({ id: product.id, commerceId, entity: "product", version: product.serverVersion, serverVersion: product.serverVersion,
      updatedAt: typeof product.updatedAt === "string" ? product.updatedAt : new Date().toISOString(), dirty: false, deleted: false,
      data: product as unknown as JsonValue } satisfies LocalRecord);
  }
  await done;
}

export async function applyProductPullPage(db: CommerceDatabase, commerceId: string, changes: ServerChange[], nextCursor: string): Promise<void> {
  const tx = db.transaction([RECORDS_STORE, OUTBOX_STORE, META_STORE], "readwrite");
  const done = transactionDone(tx);
  const records = tx.objectStore(RECORDS_STORE);
  const outbox = tx.objectStore(OUTBOX_STORE);
  const jobs = await requestResult<Array<{ id: string; entity: string; entityId: string; status: string; leaseUntil: number | null; leaseToken: string | null }>>(outbox.getAll());
  for (const change of changes) {
    const current = await requestResult<LocalRecord | undefined>(records.get(["product", change.entityId]));
    if (current?.dirty && current.serverVersion !== null && change.serverVersion <= current.serverVersion) continue;
    if (current?.dirty) {
      for (const job of jobs) {
        if (job.entity === "product" && job.entityId === change.entityId && job.status !== "conflict") {
          outbox.put({ ...job, status: "conflict", leaseUntil: null, leaseToken: null, lastError: "Modification distante reçue pendant une modification locale." });
        }
      }
      continue;
    }
    records.put({ id: change.entityId, commerceId, entity: "product", version: change.serverVersion, serverVersion: change.serverVersion,
      updatedAt: new Date().toISOString(), dirty: false, deleted: change.deleted, data: change.data ?? null } satisfies LocalRecord);
  }
  tx.objectStore(META_STORE).put({ key: "product-cursor", value: nextCursor });
  await done;
}

export async function resolveProductConflict(
  db: CommerceDatabase,
  commerceId: string,
  productId: string,
  remoteProduct: Record<string, unknown> | null,
  choice: "local" | "server",
): Promise<void> {
  const tx = db.transaction([RECORDS_STORE, OUTBOX_STORE], "readwrite");
  const done = transactionDone(tx);
  const records = tx.objectStore(RECORDS_STORE);
  const outbox = tx.objectStore(OUTBOX_STORE);
  const current = await requestResult<LocalRecord | undefined>(records.get(["product", productId]));
  const jobs = await requestResult<Array<{ id: string; entity: string; entityId: string; status: string; baseVersion: number | null; [key: string]: unknown }>>(outbox.getAll());
  const conflicts = jobs.filter((job) => job.entity === "product" && job.entityId === productId && job.status === "conflict");
  if (!conflicts.length) { await done; return; }
  if (choice === "server") {
    if (remoteProduct && typeof remoteProduct.serverVersion === "number") {
      records.put({ id: productId, commerceId, entity: "product", version: remoteProduct.serverVersion, serverVersion: remoteProduct.serverVersion,
        updatedAt: typeof remoteProduct.updatedAt === "string" ? remoteProduct.updatedAt : new Date().toISOString(), dirty: false, deleted: false,
        data: remoteProduct as unknown as JsonValue } satisfies LocalRecord);
    } else {
      records.delete(["product", productId]);
    }
    for (const job of conflicts) outbox.delete(job.id);
  } else {
    if (!current || !remoteProduct || typeof remoteProduct.serverVersion !== "number") {
      tx.abort(); await done.catch(() => undefined);
      throw new Error("Impossible de conserver la version locale : la fiche serveur n’existe plus.");
    }
    if (!globalThis.crypto?.randomUUID) { tx.abort(); await done.catch(() => undefined); throw new Error("Un générateur UUID sécurisé est requis pour résoudre le conflit."); }
    records.put({ ...current, serverVersion: remoteProduct.serverVersion, dirty: true } satisfies LocalRecord);
    const first = conflicts[0]!;
    const superseded = conflicts.slice(1);
    outbox.put({ ...first, idempotencyKey: globalThis.crypto.randomUUID(), operation: current.deleted ? "delete" : "update",
      payload: current.deleted ? null : current.data, localVersion: current.version, status: "pending", baseVersion: remoteProduct.serverVersion,
      attempts: 0, nextAttemptAt: Date.now(), leaseUntil: null, leaseToken: null, lastError: undefined });
    for (const job of superseded) outbox.delete(job.id);
  }
  await done;
}
