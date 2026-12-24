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
  const tx = db.transaction(RECORDS_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(RECORDS_STORE);
  for (const product of products) {
    if (typeof product.id !== "string" || typeof product.serverVersion !== "number") continue;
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
