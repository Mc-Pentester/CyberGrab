import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_PUSH_BATCH_SIZE,
  parsePullRequest,
  parsePushRequest,
} from "../../src/sync/protocol";

const mutation = {
  idempotencyKey: "idem-001",
  entity: "order",
  entityId: "order-001",
  operation: "create",
  payload: { lines: [{ productId: "p-1", quantity: 2 }] },
  baseVersion: null,
  localVersion: 1,
};

test("accepte un lot push valide sans accepter un commerceId fourni par le client", () => {
  const parsed = parsePushRequest({
    protocolVersion: 1,
    deviceId: "device-001",
    mutations: [mutation],
    commerceId: "must-not-be-trusted",
  });
  assert.equal(parsed.mutations.length, 1);
  assert.equal("commerceId" in parsed, false);
});

test("refuse les entités de paiement et les opérations non autorisées", () => {
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, entity: "payment" }] }),
    /Entité non autorisée/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, operation: "confirm-payment" }] }),
    /Opération de synchronisation non autorisée/,
  );
});

test("refuse un payload null pour une création ou modification", () => {
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, payload: null }] }),
    /Payload invalide/,
  );
});

test("refuse les clés d'idempotence dupliquées dans un même lot", () => {
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [mutation, { ...mutation, entityId: "order-002" }] }),
    /clé d'idempotence/,
  );
});

test("refuse les payloads trop volumineux et les versions absentes ou invalides", () => {
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, payload: "x".repeat(256_001) }] }),
    /256 Ko/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, baseVersion: -1 }] }),
    /baseVersion/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, baseVersion: undefined }] }),
    /baseVersion/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, localVersion: undefined }] }),
    /localVersion/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, localVersion: -1 }] }),
    /localVersion/,
  );
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations: [{ ...mutation, payload: "é".repeat(130_000) }] }),
    /256 Ko/,
  );
});

test("borne la taille des lots push", () => {
  const mutations = Array.from({ length: MAX_PUSH_BATCH_SIZE + 1 }, (_, index) => ({
    ...mutation,
    idempotencyKey: `idem-${index}`,
    entityId: `order-${index}`,
  }));
  assert.throws(
    () => parsePushRequest({ protocolVersion: 1, deviceId: "d1", mutations }),
    /1 à 50 opérations/,
  );
});

test("applique une limite pull par défaut et refuse une limite excessive", () => {
  assert.equal(parsePullRequest({ protocolVersion: 1 }).limit, 100);
  assert.throws(
    () => parsePullRequest({ protocolVersion: 1, cursor: null, limit: 201 }),
    /compris entre 1 et 200/,
  );
});
