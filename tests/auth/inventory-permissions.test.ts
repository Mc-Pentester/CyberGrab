import assert from "node:assert/strict";
import test from "node:test";
import { hasPermission } from "../../src/auth/permissions";

test("OWNER, ADMIN et MANAGER peuvent gérer les stocks et compter ; STAFF consulte seulement", () => {
  for (const role of ["OWNER", "ADMIN", "MANAGER"] as const) {
    assert.equal(hasPermission(role, "inventory.read"), true);
    assert.equal(hasPermission(role, "inventory.adjust"), true);
    assert.equal(hasPermission(role, "inventory.count"), true);
  }
  assert.equal(hasPermission("STAFF", "inventory.read"), true);
  assert.equal(hasPermission("STAFF", "inventory.adjust"), false);
  assert.equal(hasPermission("STAFF", "inventory.count"), false);
});
