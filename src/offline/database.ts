import type { LocalRecord, OutboxJob } from "./types";

const DATABASE_PREFIX = "cybergrab-local-v1";
const DATABASE_VERSION = 1;

export const RECORDS_STORE = "records";
export const OUTBOX_STORE = "outbox";
export const META_STORE = "meta";

export function assertCommerceId(commerceId: string): void {
  if (!commerceId || !commerceId.trim()) {
    throw new Error("Un identifiant de commerce est obligatoire.");
  }
}

export function databaseName(commerceId: string): string {
  assertCommerceId(commerceId);
  return `${DATABASE_PREFIX}:${encodeURIComponent(commerceId.trim())}`;
}

export function openCommerceDatabase(commerceId: string): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("IndexedDB n'est pas disponible dans cet environnement."),
    );
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName(commerceId), DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(RECORDS_STORE)) {
        const records = db.createObjectStore(RECORDS_STORE, {
          keyPath: ["entity", "id"],
        });
        records.createIndex("by-commerce", "commerceId", { unique: false });
        records.createIndex("by-entity", "entity", { unique: false });
      }

      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const outbox = db.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
        outbox.createIndex("by-status-created", ["status", "createdAt"]);
        outbox.createIndex("by-idempotency-key", "idempotencyKey", {
          unique: true,
        });
        outbox.createIndex("by-entity", "entity");
      }

      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () =>
      reject(request.error ?? new Error("Impossible d'ouvrir IndexedDB."));
    request.onblocked = () =>
      reject(new Error("Ouverture IndexedDB bloquée par un autre onglet."));
  });
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Erreur IndexedDB."));
  });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Transaction IndexedDB annulée."));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Erreur de transaction IndexedDB."));
  });
}

export type CommerceDatabase = IDBDatabase;
export type StoredRecord = LocalRecord;
export type StoredOutboxJob = OutboxJob;
