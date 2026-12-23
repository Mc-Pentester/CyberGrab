import assert from "node:assert/strict";
import test from "node:test";
import {
  hashPassword,
  normalizeEmail,
  validatePassword,
  verifyPassword,
} from "../../src/auth/password";
import {
  createOpaqueSessionToken,
  hashSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "../../src/auth/session";

test("normalise les adresses e-mail sans modifier leur contenu utile", () => {
  assert.equal(normalizeEmail("  Admin@Example.COM "), "admin@example.com");
});

test("impose une longueur de mot de passe de 12 à 128 caractères Unicode", () => {
  assert.throws(() => validatePassword("court"), /entre 12 et 128/);
  assert.doesNotThrow(() => validatePassword("Correct-Horse-42"));
  assert.doesNotThrow(() => validatePassword("🔐".repeat(12)));
  assert.throws(() => validatePassword("🔐".repeat(129)), /entre 12 et 128/);
});

test("hachage Argon2id vérifiable et jamais égal au mot de passe", async () => {
  const password = "Correct-Horse-Battery-42";
  const passwordHash = await hashPassword(password);

  assert.notEqual(passwordHash, password);
  assert.match(passwordHash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(passwordHash, password), true);
  assert.equal(await verifyPassword(passwordHash, "Incorrect-Password"), false);
  assert.equal(await verifyPassword("not-an-argon-hash", password), false);
});

test("génère des jetons de session opaques aléatoires et ne stocke qu'une empreinte", () => {
  const first = createOpaqueSessionToken();
  const second = createOpaqueSessionToken();

  assert.equal(first.length, 43);
  assert.notEqual(first, second);
  assert.notEqual(hashSessionToken(first), first);
  assert.match(hashSessionToken(first), /^[a-f0-9]{64}$/);
  assert.equal(SESSION_COOKIE_NAME, "cybergrab_session");
  assert.equal(SESSION_TTL_MS, 12 * 60 * 60 * 1000);
});
