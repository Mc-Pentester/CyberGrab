import type { JsonValue, MutationOperation, OfflineEntity } from "../offline/types";

export const SYNC_PROTOCOL_VERSION = 1;
export const MAX_PUSH_BATCH_SIZE = 50;
export const MAX_PULL_PAGE_SIZE = 200;
export const MAX_SYNC_PAYLOAD_BYTES = 256_000;

export interface SyncMutation {
  idempotencyKey: string;
  entity: OfflineEntity;
  entityId: string;
  operation: MutationOperation;
  payload: JsonValue | null;
  baseVersion: number | null;
  localVersion: number;
}

export interface PushRequest {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  deviceId: string;
  mutations: SyncMutation[];
}

export type PushMutationResult =
  | {
      idempotencyKey: string;
      status: "applied" | "duplicate";
      serverVersion: number;
      changeCursor: string;
    }
  | {
      idempotencyKey: string;
      status: "conflict";
      serverVersion: number;
      current: {
        deleted: boolean;
        data: JsonValue | null;
      };
    }
  | {
      idempotencyKey: string;
      status: "rejected";
      code: "VALIDATION_ERROR" | "FORBIDDEN" | "DEPENDENCY_MISSING" | "UNSUPPORTED";
      retryable: false;
      message: string;
    };

export interface PushResponse {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  results: PushMutationResult[];
}

export interface PullRequest {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  cursor: string | null;
  limit: number;
}

export interface ServerChange {
  changeCursor: string;
  entity: OfflineEntity;
  entityId: string;
  serverVersion: number;
  deleted: boolean;
  data: JsonValue | null;
}

export interface PullResponse {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  changes: ServerChange[];
  nextCursor: string;
  hasMore: boolean;
}

const ENTITIES = new Set<OfflineEntity>([
  "customer",
  "product",
  "inventory-adjustment",
  "order",
  "service-request",
  "dining-area",
  "dining-table",
]);
const OPERATIONS = new Set<MutationOperation>(["create", "update", "delete"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > 32) return false;
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  if (!isObject(value)) return false;
  return Object.values(value).every((item) => isJsonValue(item, depth + 1));
}

function assertIdentifier(value: unknown, field: string, maxLength = 128): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} doit être une chaîne non vide de ${maxLength} caractères maximum.`);
  }
}

function assertVersion(value: unknown, field: string): asserts value is number;
function assertVersion(value: unknown, field: string, nullable: true): asserts value is number | null;
function assertVersion(value: unknown, field: string, nullable = false): asserts value is number | null {
  if (nullable && value === null) return;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} doit être un entier positif ou nul.`);
  }
}

export function parsePushRequest(value: unknown): PushRequest {
  if (!isObject(value)) throw new Error("Le corps push doit être un objet.");
  if (value.protocolVersion !== SYNC_PROTOCOL_VERSION) {
    throw new Error("Version du protocole de synchronisation non prise en charge.");
  }
  assertIdentifier(value.deviceId, "deviceId");
  if (!Array.isArray(value.mutations) || value.mutations.length === 0 || value.mutations.length > MAX_PUSH_BATCH_SIZE) {
    throw new Error(`mutations doit contenir de 1 à ${MAX_PUSH_BATCH_SIZE} opérations.`);
  }

  const seenKeys = new Set<string>();
  const mutations = value.mutations.map((candidate, index): SyncMutation => {
    if (!isObject(candidate)) throw new Error(`mutations[${index}] doit être un objet.`);
    assertIdentifier(candidate.idempotencyKey, `mutations[${index}].idempotencyKey`);
    assertIdentifier(candidate.entityId, `mutations[${index}].entityId`);
    if (seenKeys.has(candidate.idempotencyKey)) {
      throw new Error("Une clé d'idempotence ne peut apparaître deux fois dans un même lot.");
    }
    seenKeys.add(candidate.idempotencyKey);
    if (typeof candidate.entity !== "string" || !ENTITIES.has(candidate.entity as OfflineEntity)) {
      throw new Error("Entité non autorisée pour la synchronisation.");
    }
    if (typeof candidate.operation !== "string" || !OPERATIONS.has(candidate.operation as MutationOperation)) {
      throw new Error("Opération de synchronisation non autorisée.");
    }
    if (candidate.operation === "delete" ? candidate.payload !== null : candidate.payload === null || !isJsonValue(candidate.payload)) {
      throw new Error("Payload invalide pour cette opération.");
    }
    if (candidate.payload !== null && new TextEncoder().encode(JSON.stringify(candidate.payload)).byteLength > MAX_SYNC_PAYLOAD_BYTES) {
      throw new Error("Le payload dépasse la limite autorisée de 256 Ko.");
    }
    const baseVersion = candidate.baseVersion;
    assertVersion(baseVersion, `mutations[${index}].baseVersion`, true);
    assertVersion(candidate.localVersion, `mutations[${index}].localVersion`);
    return {
      idempotencyKey: candidate.idempotencyKey,
      entity: candidate.entity as OfflineEntity,
      entityId: candidate.entityId,
      operation: candidate.operation as MutationOperation,
      payload: candidate.payload as JsonValue | null,
      baseVersion,
      localVersion: candidate.localVersion,
    };
  });

  return { protocolVersion: SYNC_PROTOCOL_VERSION, deviceId: value.deviceId, mutations };
}

export function parsePullRequest(value: unknown): PullRequest {
  if (!isObject(value) || value.protocolVersion !== SYNC_PROTOCOL_VERSION) {
    throw new Error("Requête pull invalide ou version du protocole non prise en charge.");
  }
  if (value.cursor !== null && value.cursor !== undefined) {
    assertIdentifier(value.cursor, "cursor", 512);
  }
  const limit = value.limit ?? 100;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_PULL_PAGE_SIZE) {
    throw new Error(`limit doit être compris entre 1 et ${MAX_PULL_PAGE_SIZE}.`);
  }
  return {
    protocolVersion: SYNC_PROTOCOL_VERSION,
    cursor: (value.cursor as string | null | undefined) ?? null,
    limit,
  };
}
