export type OfflineEntity =
  | "customer"
  | "product"
  | "inventory-adjustment"
  | "order"
  | "service-request"
  | "dining-area"
  | "dining-table";

export type MutationOperation = "create" | "update" | "delete";
export type OutboxStatus = "pending" | "processing" | "failed" | "conflict";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface LocalRecord {
  id: string;
  commerceId: string;
  entity: OfflineEntity;
  version: number;
  serverVersion: number | null;
  updatedAt: string;
  dirty: boolean;
  deleted?: boolean;
  data: JsonValue;
}

export interface OutboxJob {
  id: string;
  idempotencyKey: string;
  commerceId: string;
  entity: OfflineEntity;
  entityId: string;
  operation: MutationOperation;
  payload: JsonValue | null;
  baseVersion: number | null;
  localVersion: number;
  sequence: number;
  createdAt: string;
  attempts: number;
  status: OutboxStatus;
  nextAttemptAt: number;
  leaseUntil: number | null;
  leaseToken: string | null;
  lastError?: string;
}

export interface EnqueueMutationInput {
  entity: OfflineEntity;
  entityId: string;
  operation: MutationOperation;
  payload: JsonValue | null;
  baseVersion?: number | null;
  expectedLocalVersion?: number;
  idempotencyKey?: string;
}
