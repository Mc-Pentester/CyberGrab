import {
  OUTBOX_STORE,
  RECORDS_STORE,
  type CommerceDatabase,
  requestResult,
  transactionDone,
} from "./database";
import type {
  EnqueueMutationInput,
  LocalRecord,
  OutboxJob,
} from "./types";

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  throw new Error("Un générateur UUID sécurisé est requis.");
}

function validateInput(input: EnqueueMutationInput): void {
  if (!input.entityId.trim()) throw new Error("entityId est obligatoire.");
  if (input.operation === "delete" && input.payload !== null) {
    throw new Error("Une suppression doit avoir un payload null.");
  }
  if (input.operation !== "delete" && input.payload === null) {
    throw new Error("Une création ou modification exige un payload.");
  }
  if (
    input.baseVersion !== undefined &&
    input.baseVersion !== null &&
    (!Number.isInteger(input.baseVersion) || input.baseVersion < 0)
  ) {
    throw new Error("baseVersion doit être un entier positif ou nul.");
  }
}

export async function enqueueLocalMutation(
  db: CommerceDatabase,
  commerceId: string,
  input: EnqueueMutationInput,
): Promise<OutboxJob> {
  validateInput(input);
  const now = new Date();
  const id = createId();
  const idempotencyKey = input.idempotencyKey ?? createId();

  const record: LocalRecord = {
    id: input.entityId,
    commerceId,
    entity: input.entity,
    version: (input.baseVersion ?? 0) + 1,
    updatedAt: now.toISOString(),
    dirty: true,
    deleted: input.operation === "delete",
    data: input.payload,
  };

  const job: OutboxJob = {
    id,
    idempotencyKey,
    commerceId,
    entity: input.entity,
    entityId: input.entityId,
    operation: input.operation,
    payload: input.payload,
    baseVersion: input.baseVersion ?? null,
    createdAt: now.toISOString(),
    attempts: 0,
    status: "pending",
    nextAttemptAt: now.getTime(),
    leaseUntil: null,
  };

  const transaction = db.transaction(
    [RECORDS_STORE, OUTBOX_STORE],
    "readwrite",
  );
  transaction.objectStore(RECORDS_STORE).put(record);
  transaction.objectStore(OUTBOX_STORE).add(job);
  await transactionDone(transaction);
  return job;
}

export async function listOutboxJobs(
  db: CommerceDatabase,
): Promise<OutboxJob[]> {
  const transaction = db.transaction(OUTBOX_STORE, "readonly");
  const result = await requestResult<OutboxJob[]>(
    transaction.objectStore(OUTBOX_STORE).getAll(),
  );
  await transactionDone(transaction);
  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function claimNextOutboxJob(
  db: CommerceDatabase,
  now = Date.now(),
  leaseDurationMs = 30_000,
): Promise<OutboxJob | null> {
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error("La durée du verrou doit être positive.");
  }

  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const store = transaction.objectStore(OUTBOX_STORE);
  const jobs = await requestResult<OutboxJob[]>(store.getAll());
  const candidate = jobs
    .filter((job) => {
      const expiredLease =
        job.status === "processing" &&
        job.leaseUntil !== null &&
        job.leaseUntil <= now;
      const ready =
        (job.status === "pending" || job.status === "failed") &&
        job.nextAttemptAt <= now;
      return ready || expiredLease;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

  if (!candidate) {
    await transactionDone(transaction);
    return null;
  }

  const claimed: OutboxJob = {
    ...candidate,
    status: "processing",
    leaseUntil: now + leaseDurationMs,
  };
  store.put(claimed);
  await transactionDone(transaction);
  return claimed;
}

export async function markOutboxJobFailed(
  db: CommerceDatabase,
  jobId: string,
  error: string,
  now = Date.now(),
): Promise<void> {
  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const store = transaction.objectStore(OUTBOX_STORE);
  const job = await requestResult<OutboxJob | undefined>(store.get(jobId));
  if (!job) {
    await transactionDone(transaction);
    return;
  }

  const attempts = job.attempts + 1;
  const delay = Math.min(1_000 * 2 ** Math.min(attempts - 1, 8), 300_000);
  store.put({
    ...job,
    attempts,
    status: "failed",
    nextAttemptAt: now + delay,
    leaseUntil: null,
    lastError: error.slice(0, 500),
  } satisfies OutboxJob);
  await transactionDone(transaction);
}

export async function markOutboxJobConflict(
  db: CommerceDatabase,
  jobId: string,
  reason: string,
): Promise<void> {
  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  const store = transaction.objectStore(OUTBOX_STORE);
  const job = await requestResult<OutboxJob | undefined>(store.get(jobId));
  if (job) {
    store.put({
      ...job,
      status: "conflict",
      leaseUntil: null,
      lastError: reason.slice(0, 500),
    } satisfies OutboxJob);
  }
  await transactionDone(transaction);
}

export async function acknowledgeOutboxJob(
  db: CommerceDatabase,
  jobId: string,
): Promise<void> {
  const transaction = db.transaction(OUTBOX_STORE, "readwrite");
  transaction.objectStore(OUTBOX_STORE).delete(jobId);
  await transactionDone(transaction);
}
