import assert from "node:assert/strict";
import test from "node:test";
import {
  isJsonRequest,
  readJsonObject,
  validateSameOriginMutation,
} from "../../src/auth/request-security";

const appOrigin = "https://cybergrab.example";

function mutation(headers: Record<string, string> = {}) {
  return new Request(`${appOrigin}/api/auth/login`, {
    method: "POST",
    headers: {
      origin: appOrigin,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body: JSON.stringify({ email: "owner@example.test" }),
  });
}

test("autorise une mutation de même origine", () => {
  assert.equal(validateSameOriginMutation(mutation(), appOrigin), null);
});

test("refuse Origin absent, invalide ou différent", () => {
  assert.equal(validateSameOriginMutation(mutation({ origin: "" }), appOrigin), "origin");
  assert.equal(validateSameOriginMutation(mutation({ origin: "null" }), appOrigin), "origin");
  assert.equal(
    validateSameOriginMutation(mutation({ origin: "https://evil.example" }), appOrigin),
    "origin",
  );
});

test("refuse les métadonnées Fetch cross-site et same-site", () => {
  assert.equal(
    validateSameOriginMutation(mutation({ "sec-fetch-site": "cross-site" }), appOrigin),
    "fetch-metadata",
  );
  assert.equal(
    validateSameOriginMutation(mutation({ "sec-fetch-site": "same-site" }), appOrigin),
    "fetch-metadata",
  );
});

test("exige le type JSON attendu", () => {
  assert.equal(isJsonRequest(mutation()), true);
  assert.equal(isJsonRequest(mutation({ "content-type": "text/plain" })), false);
});

test("lit un objet JSON valide et rejette les corps non-objets", async () => {
  const request = new Request(`${appOrigin}/api/auth/login`, {
    method: "POST",
    body: JSON.stringify({ email: "owner@example.test" }),
  });
  assert.deepEqual(await readJsonObject(request), { email: "owner@example.test" });

  const invalid = new Request(`${appOrigin}/api/auth/login`, {
    method: "POST",
    body: JSON.stringify(["not", "an", "object"]),
  });
  await assert.rejects(readJsonObject(invalid), /Corps JSON invalide/);
});

test("rejette les corps JSON dépassant la limite", async () => {
  const request = new Request(`${appOrigin}/api/auth/login`, {
    method: "POST",
    body: JSON.stringify({ value: "x".repeat(100) }),
  });
  await assert.rejects(readJsonObject(request, 32), /Corps JSON invalide/);
});
