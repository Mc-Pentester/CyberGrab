import assert from "node:assert/strict";
import test from "node:test";
import {
  bootstrapFirstCommerce,
  normalizeCommerceSlug,
  validateBootstrapInput,
} from "../../scripts/bootstrap-owner.mjs";

const validInput = {
  commerceName: "Boutique Centrale",
  commerceSlug: "boutique-centrale",
  ownerName: "Compte Propriétaire",
  email: " OWNER@EXAMPLE.COM ",
  password: "Correct-Horse-Battery-42",
  passwordConfirmation: "Correct-Horse-Battery-42",
};

test("normalise le slug et les données du propriétaire", () => {
  assert.equal(normalizeCommerceSlug("  Boutique-Centrale  "), "boutique-centrale");
  assert.deepEqual(validateBootstrapInput(validInput), {
    commerceName: "Boutique Centrale",
    commerceSlug: "boutique-centrale",
    ownerName: "Compte Propriétaire",
    email: "owner@example.com",
  });
});

test("refuse les slugs ambigus et les données invalides", () => {
  assert.throws(() => validateBootstrapInput({ ...validInput, commerceSlug: "ab" }), /slug/);
  assert.throws(() => validateBootstrapInput({ ...validInput, commerceSlug: "-commerce-" }), /slug/);
  assert.throws(() => validateBootstrapInput({ ...validInput, email: "invalid" }), /e-mail/);
  assert.throws(() => validateBootstrapInput({ ...validInput, password: "short" }), /12 et 128/);
  assert.throws(() => validateBootstrapInput({ ...validInput, passwordConfirmation: "different-password" }), /ne correspondent pas/);
});

test("refuse une base déjà initialisée sans créer de données", async () => {
  let createCalls = 0;
  const tx = {
    commerce: { count: async () => 1, create: async () => { createCalls += 1; } },
    user: { count: async () => 0, create: async () => { createCalls += 1; } },
    membership: { create: async () => { createCalls += 1; } },
    auditLog: { create: async () => { createCalls += 1; } },
  };
  const prisma = {
    $transaction: async (callback, options) => {
      assert.equal(options.isolationLevel, "Serializable");
      return callback(tx);
    },
  };

  await assert.rejects(bootstrapFirstCommerce(validInput, prisma), /contient déjà/);
  assert.equal(createCalls, 0);
});

test("crée commerce, propriétaire OWNER, membership et audit dans une transaction", async () => {
  const calls = [];
  const tx = {
    commerce: {
      count: async () => 0,
      create: async ({ data }) => {
        calls.push(["commerce", data]);
        return { id: "commerce-1", ...data };
      },
    },
    user: {
      count: async () => 0,
      create: async ({ data }) => {
        calls.push(["user", data]);
        return { id: "user-1", ...data };
      },
    },
    membership: {
      create: async ({ data }) => calls.push(["membership", data]),
    },
    auditLog: {
      create: async ({ data }) => calls.push(["audit", data]),
    },
  };
  const prisma = {
    $transaction: async (callback, options) => {
      assert.equal(options.isolationLevel, "Serializable");
      return callback(tx);
    },
  };

  const result = await bootstrapFirstCommerce(validInput, prisma);

  assert.deepEqual(result, {
    commerceId: "commerce-1",
    commerceName: "Boutique Centrale",
    commerceSlug: "boutique-centrale",
    ownerEmail: "owner@example.com",
  });
  assert.equal(calls.length, 4);
  assert.equal(calls[1][1].passwordHash.startsWith("$argon2id$"), true);
  assert.equal(calls[1][1].passwordHash.includes(validInput.password), false);
  assert.deepEqual(calls[2][1], {
    commerceId: "commerce-1",
    userId: "user-1",
    role: "OWNER",
    active: true,
  });
  assert.equal(calls[3][1].action, "commerce.bootstrap");
});
