import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { prisma } from "../../src/server/prisma";
import {
  consumeLoginAttemptLimits,
  pruneExpiredLoginRateLimits,
} from "../../src/auth/rate-limit";

const secret = "test-only-login-rate-limit-secret-with-32-bytes-minimum";

after(async () => {
  await prisma.$disconnect();
});

test("applique les limites distinctes du compte", async () => {
  const suffix = randomUUID();
  const results = [];
  for (let index = 0; index < 3; index += 1) {
    results.push(await consumeLoginAttemptLimits({
      accountIdentifier: "rate-limit-" + suffix + "@example.test",
      clientIp: "198.51.100.21",
      secret,
      accountLimit: 2,
      ipLimit: 10,
    }));
  }
  assert.deepEqual(results.map((result) => result.allowed), [true, true, false]);
  assert.equal(results[2]?.limitedBy, "account");
  assert.equal(results[2]?.accountAttempts, 3);
  assert.ok((results[2]?.retryAfterSeconds ?? 0) > 0);
});

test("applique aussi une limite partagée par adresse IP", async () => {
  const suffix = randomUUID();
  const results = [];
  for (let index = 0; index < 3; index += 1) {
    results.push(await consumeLoginAttemptLimits({
      accountIdentifier: "different-" + index + "-" + suffix + "@example.test",
      clientIp: "198.51.100.88",
      secret,
      accountLimit: 10,
      ipLimit: 2,
    }));
  }
  assert.deepEqual(results.map((result) => result.allowed), [true, true, false]);
  assert.equal(results[2]?.limitedBy, "ip");
});

test("les requêtes concurrentes ne dépassent pas le seuil autorisé", async () => {
  const suffix = randomUUID();
  const results = await Promise.all(
    Array.from({ length: 12 }, () => consumeLoginAttemptLimits({
      accountIdentifier: "parallel-" + suffix + "@example.test",
      clientIp: "203.0.113.77",
      secret,
      accountLimit: 4,
      ipLimit: 100,
    })),
  );
  assert.equal(results.filter((result) => result.allowed).length, 4);
  assert.equal(results.filter((result) => !result.allowed).length, 8);
});

test("réinitialise une fenêtre expirée et nettoie les compteurs expirés", async () => {
  const suffix = randomUUID();
  const accountIdentifier = "expiry-" + suffix + "@example.test";
  const clientIp = "192.0.2.44";
  const now = new Date("2026-01-01T00:00:00.000Z");
  const first = await consumeLoginAttemptLimits({
    accountIdentifier, clientIp, secret, now, accountLimit: 1, ipLimit: 1, windowMs: 60_000,
  });
  const nextWindow = await consumeLoginAttemptLimits({
    accountIdentifier,
    clientIp,
    secret,
    now: new Date(now.getTime() + 60_001),
    accountLimit: 1,
    ipLimit: 1,
    windowMs: 60_000,
  });
  assert.equal(first.allowed, true);
  assert.equal(nextWindow.allowed, true);
  assert.equal(nextWindow.accountAttempts, 1);

  const deleted = await pruneExpiredLoginRateLimits(100);
  assert.ok(deleted >= 2);
});

test("refuse une clé secrète absente ou trop courte", async () => {
  await assert.rejects(
    consumeLoginAttemptLimits({
      accountIdentifier: "nobody@example.test",
      clientIp: "192.0.2.1",
      secret: "too-short",
    }),
    /LOGIN_RATE_LIMIT_SECRET/,
  );
});
