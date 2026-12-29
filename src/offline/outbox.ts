import {
  OUTBOX_STORE,
  RECORDS_STORE,
  databaseName,
  type CommerceDatabase,
  requestResult,
  transactionDone,
} from "./database";
import type {
  EnqueueMutationInput,
  LocalRecord,
  OfflineEntity,
  OutboxJob,
} from "./types";

const ALLOWED_OFFLINE_ENTITIES = new Set<OfflineEntity>([
  "customer",
  "product",
  "inventory-adjustment",
  "order",
  "service-request",
  "dining-area",
  "dining-table",
]);

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  throw new Error("Un générateur UUID sécurisé est requis.");
}

function validateInput(input: EnqueueMutationInput): void {
  if (!ALLOWED_OFFLINE_ENTITIES.has(input.entity)) {
    throw new Error("Cette entité n'est pas autorisée dans le stockage hors ligne.");
  }
  if (!["create", "update", "delete"].includes(input.operation)) {
    throw new Error("Cette opération hors ligne n'est pas autorisée.");
  }
  if (typeof input.entityId !== "string" || !input.entityId.trim()) {
    throw new Error("entityId est obligatoire.");
  }
  if (input.idempotencyKey !== undefined && !input.idempotencyKey.trim()) {
    throw new Error("idempotencyKey ne peut pas être vide.");
  }
  if (input.operation === "delete" && input.payload !== null) {
    throw new Error("Une suppression doit avoir un payload null.");
  }
  if (input.operation !== "delete" && input.payload === null) {
    throw new Error("Une création ou modification exige un payload.");
  }
  if (input.payload !== null) {
    const serialized = JSON.stringify(input.payload);
    if (typeof serialized !== "string") {
      throw new Error("Le payload doit être une valeur JSON valide.");
    }
    if (serialized.length > 256_000) {
      throw new Error("Le payload local dépasse la limite de 256 Ko.");
    }
  }
  if (
    input.baseVersion !== undefined &&
    input.baseVersion !== null &&
    (!Number.isInteger(input.baseVersion) || input.baseVersion < 0)
  ) {
    throw new Error("baseVersion doit être un entier positif ou nul.");
  }
  if (
    input.expectedLocalVersion !== undefined &&
    (!Number.isInteger(input.expectedLocalVersion) || input.expectedLocalVersion < 0)
  ) {
    throw new Error("expectedLocalVersion doit être un entier positif ou nul.");
  }
}

export async function enqueueLocalMutation(
  db: CommerceDatabase,
  commerceId: string,
  input: EnqueueMutationInput,
): Promise<OutboxJob> {
  validateInput(input);
  if (db.name !== databaseName(commerceId)) {
    throw new Error("La base IndexedDB ne correspond pas au commerce actif.");
  }

  const now = new Date();
  const jobId = createId();
  const idempotencyKey = input.idempotencyKey ?? createId();
  const transaction = db.transaction(
    [RECORDS_STORE, OUTBOX_STORE, "meta"],
    "readwrite",
  );
  const completed = transactionDone(transaction);
  const records = transaction.objectStore(RECORDS_STORE);
  const current = await requestResult<LocalRecord | undefined>(
    records.get([input.entity, input.entityId]),
  );
  const outbox = transaction.objectStore(OUTBOX_STORE);
  const queuedJobs = await requestResult<OutboxJob[]>(outbox.getAll());
  const previousMutation = queuedJobs
    .filter((queued) =>
      queued.entity === input.entity &&
      queued.entityId === input.entityId,
    )
    .sort((a, b) => a.sequence - b.sequence)[0];
  const meta = transaction.objectStore("meta");
  const sequenceEntry = await requestResult<{ key: string; value: number } | undefined>(
    meta.get("outbox-sequence"),
  );
  const sequence = (sequenceEntry?.value ?? 0) + 1;

  if (input.operation === "create" && current && !current.deleted) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("Cette entité existe déjà localement.");
  }
  if (input.operation !== "create" && !current) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("L'entité à modifier est introuvable localement.");
  }
  if (
    current &&
    input.expectedLocalVersion !== undefined &&
    current.version !== input.expectedLocalVersion
  ) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("Conflit local : la version de base est obsolète.");
  }

  const localVersion = (current?.version ?? input.baseVersion ?? 0) + 1;
  const record: LocalRecord = {
    id: input.entityId,
    commerceId,
    entity: input.entity,
    version: localVersion,
    serverVersion: input.operation === "create" ? null : current?.serverVersion ?? input.baseVersion ?? null,
    updatedAt: now.toISOString(),
    dirty: true,
    deleted: input.operation === "delete",
    data: input.payload,
  };

  meta.put({ key: "outbox-sequence", value: sequence });
  const job: OutboxJob = {
    id: jobId,
    idempotencyKey,
    commerceId,
    entity: input.entity,
    entityId: input.entityId,
    operation: input.operation,
    payload: input.payload,
    // Keep every unsent mutation on the same base until its predecessor
    // is acknowledged; acknowledgeOutboxJob then rebases the next batch.
    baseVersion: previousMutation
      ? previousMutation.baseVersion
      : (input.baseVersion ?? current?.serverVersion ?? null),
    localVersion,
    sequence,
    createdAt: now.toISOString(),
    attempts: 0,
    status: "pending",
    nextAttemptAt: now.getTime(),
    leaseUntil: null,
    leaseToken: null,
  };

  records.put(record);
  transaction.objectStore(OUTBOX_STORE).add(job);
  await completed;
  return job;
}

export async function getLocalRecord(
  db: CommerceDatabase,
  entity: LocalRecord["entity"],
  entityId: string,
): Promise<LocalRecord | undefined> {
  const transaction = db.transaction(RECORDS_STORE, "readonly");
  const completed = transactionDone(transaction);
  const record = await requestResult<LocalRecord | undefined>(
    transaction.objectStore(RECORDS_STORE).get([entity, entityId]),
  );
  await completed;
  return record;
}

export async function listLocalRecords(
  db: CommerceDatabase,
  entity: LocalRecord["entity"],
): Promise<LocalRecord[]> {
  const transaction = db.transaction(RECORDS_STORE, "readonly");
  const completed = transactionDone(transaction);
  const records = await requestResult<LocalRecord[]>(
    transaction.objectStore(RECORDS_STORE).index("by-entity").getAll(entity),
  );
  await completed;
  return records;
}

export async function listOutboxJobs(
  db: CommerceDatabase,
): Promise<OutboxJob[]> {
  const transaction = db.transaction(OUTBOX_STORE, "readonly");
  const completed = transactionDone(transaction);
  const result = await requestResult<OutboxJob[]>(
    transaction.objectStore(OUTBOX_STORE).getAll(),
  );
  await completed;
  return result.sort((a, b) => a.sequence - b.sequence);
}

export async function claimNextOutboxJob(
  db: CommerceDatabase,
  now = Date.now(),
  leaseDurationMs = 30_000,
  entity?: OfflineEntity,
  predicate?: (job: OutboxJob) => boolean,
): Promise<OutboxJob | null> {
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error("La durée du verrou doit être positive.");
  }

  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const completed = transactionDone(transaction);
  const store = transaction.objectStore(OUTBOX_STORE);
  const jobs = await requestResult<OutboxJob[]>(store.getAll());
  const ordered = jobs.sort((a, b) => a.sequence - b.sequence);

  const candidate = ordered.find((job) => {
    if (entity && job.entity !== entity) return false;
    if (predicate && !predicate(job)) return false;
    const earlierUnresolved = ordered.some(
      (other) =>
        other.entity === job.entity &&
        other.entityId === job.entityId &&
        other.sequence < job.sequence,
    );
    if (earlierUnresolved) return false;

    const expiredLease =
      job.status === "processing" &&
      job.leaseUntil !== null &&
      job.leaseUntil <= now;
    const ready =
      (job.status === "pending" || job.status === "failed") &&
      job.nextAttemptAt <= now;
    return ready || expiredLease;
  });

  if (!candidate) {
    await completed;
    return null;
  }

  const claimed: OutboxJob = {
    ...candidate,
    status: "processing",
    leaseUntil: now + leaseDurationMs,
    leaseToken: createId(),
  };
  store.put(claimed);
  await completed;
  return claimed;
}

export async function markOutboxJobFailed(
  db: CommerceDatabase,
  jobId: string,
  leaseToken: string,
  error: string,
  now = Date.now(),
): Promise<void> {
  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const completed = transactionDone(transaction);
  const store = transaction.objectStore(OUTBOX_STORE);
  const job = await requestResult<OutboxJob | undefined>(store.get(jobId));
  if (!job || job.status !== "processing" || job.leaseToken !== leaseToken || job.leaseUntil === null || job.leaseUntil <= now) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("Bail expiré ou invalide : le job n'est plus détenu par ce worker.");
  }
  {
    const attempts = job.attempts + 1;
    const delay = Math.min(1_000 * 2 ** Math.min(attempts - 1, 8), 300_000);
    store.put({
      ...job,
      attempts,
      status: "failed",
      nextAttemptAt: now + delay,
      leaseUntil: null,
      leaseToken: null,
      lastError: error.slice(0, 500),
    } satisfies OutboxJob);
  }
  await completed;
}

export async function markOutboxJobConflict(
  db: CommerceDatabase,
  jobId: string,
  leaseToken: string,
  reason: string,
  now = Date.now(),
): Promise<void> {
  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const completed = transactionDone(transaction);
  const store = transaction.objectStore(OUTBOX_STORE);
  const job = await requestResult<OutboxJob | undefined>(store.get(jobId));
  if (!job || job.status !== "processing" || job.leaseToken !== leaseToken || job.leaseUntil === null || job.leaseUntil <= now) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("Bail expiré ou invalide : le job n'est plus détenu par ce worker.");
  }
  {
    store.put({
      ...job,
      status: "conflict",
      leaseUntil: null,
      leaseToken: null,
      lastError: reason.slice(0, 500),
    } satisfies OutboxJob);
  }
  await completed;
}

export async function acknowledgeOutboxJob(
  db: CommerceDatabase,
  jobId: string,
  leaseToken: string,
  serverVersion: number,
  now = Date.now(),
): Promise<void> {
  if (!Number.isInteger(serverVersion) || serverVersion < 0) {
    throw new Error("serverVersion doit être un entier positif ou nul.");
  }
  const transaction = db.transaction(
    [OUTBOX_STORE, RECORDS_STORE],
    "readwrite",
  );
  const completed = transactionDone(transaction);
  const outbox = transaction.objectStore(OUTBOX_STORE);
  const job = await requestResult<OutboxJob | undefined>(outbox.get(jobId));

  if (!job || job.status !== "processing" || job.leaseToken !== leaseToken || job.leaseUntil === null || job.leaseUntil <= now) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("Bail expiré ou invalide : l'acquittement est refusé.");
  }
  if (job.baseVersion !== null && serverVersion < job.baseVersion) {
    transaction.abort();
    await completed.catch(() => undefined);
    throw new Error("La version serveur reçue est antérieure à la version de base.");
  }

  const records = transaction.objectStore(RECORDS_STORE);
  const record = await requestResult<LocalRecord | undefined>(
    records.get([job.entity, job.entityId]),
  );
  if (record) {
    if (record.serverVersion !== null && serverVersion < record.serverVersion) {
      transaction.abort();
      await completed.catch(() => undefined);
      throw new Error("Refus d'une régression de version serveur locale.");
    }
    records.put({
      ...record,
      dirty: record.version !== job.localVersion,
      serverVersion,
    } satisfies LocalRecord);
  }

  const queuedJobs = await requestResult<OutboxJob[]>(outbox.getAll());
  for (const queued of queuedJobs) {
    if (
      queued.entity === job.entity &&
      queued.entityId === job.entityId &&
      queued.id !== job.id &&
      queued.baseVersion === job.baseVersion &&
      (queued.status === "pending" || queued.status === "failed")
    ) {
      outbox.put({ ...queued, baseVersion: serverVersion });
    }
  }

  outbox.delete(jobId);
  await completed;
}
