import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { prisma } from "../../src/server/prisma";
import {
  consumeLoginAttemptLimits,
  pruneExpiredLoginRateLimits,
} from "../../src/auth/rate-limit";

const secret = "test-only-login-rate-limit-secret-with-32-bytes-minimum";
const testKeyHashes = new Set<string>();

function trackKey(scope: "account" | "ip", value: string) {
  const hash = createHmac("sha256", secret)
    .update(scope)
    .update("\0")
    .update(value.trim().toLowerCase())
    .digest("hex");
  testKeyHashes.add(hash);
}

after(async () => {
  if (testKeyHashes.size) {
    await prisma.loginRateLimit.deleteMany({
      where: { keyHash: { in: [...testKeyHashes] } },
    });
  }
  await prisma.$disconnect();
});

test("applique les limites distinctes du compte", async () => {
  const suffix = randomUUID();
  const account = "rate-limit-" + suffix + "@example.test";
  trackKey("account", account);
  trackKey("ip", "198.51.100.21");
  const results = [];
  for (let index = 0; index < 3; index += 1) {
    results.push(await consumeLoginAttemptLimits({
      accountIdentifier: account,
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
  trackKey("ip", "198.51.100.88");
  const results = [];
  for (let index = 0; index < 3; index += 1) {
    const account = "different-" + index + "-" + suffix + "@example.test";
    trackKey("account", account);
    results.push(await consumeLoginAttemptLimits({
      accountIdentifier: account,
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
  const account = "parallel-" + suffix + "@example.test";
  trackKey("account", account);
  trackKey("ip", "203.0.113.77");
  const results = await Promise.all(
    Array.from({ length: 12 }, () => consumeLoginAttemptLimits({
      accountIdentifier: account,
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
  trackKey("account", accountIdentifier);
  trackKey("ip", clientIp);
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

test("refuse une adresse IP qui n'est pas une adresse réseau valide", async () => {
  await assert.rejects(
    consumeLoginAttemptLimits({
      accountIdentifier: "invalid-ip@example.test",
      clientIp: "not-an-ip",
      secret,
    }),
    /Adresse IP cliente invalide/,
  );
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
