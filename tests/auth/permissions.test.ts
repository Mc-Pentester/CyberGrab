import assert from "node:assert/strict";
import test from "node:test";
import { assignableRoles, canAssignRole, canManageMembership, hasPermission, manageableTargetRoles } from "../../src/auth/permissions";

test("OWNER et ADMIN peuvent lire le journal d’audit, les autres rôles non", () => {
  assert.equal(hasPermission("OWNER", "audit.read"), true);
  assert.equal(hasPermission("ADMIN", "audit.read"), true);
  assert.equal(hasPermission("MANAGER", "audit.read"), false);
  assert.equal(hasPermission("STAFF", "audit.read"), false);
});

test("OWNER, ADMIN et MANAGER disposent uniquement des droits de gestion prévus", () => {
  for (const role of ["OWNER", "ADMIN", "MANAGER"] as const) {
    assert.equal(hasPermission(role, "users.read"), true);
    assert.equal(hasPermission(role, "users.create"), true);
  }
  assert.equal(hasPermission("STAFF", "users.read"), false);
  assert.equal(hasPermission("STAFF", "users.create"), false);
});

test("un administrateur ne peut ni attribuer ni gérer OWNER ou ADMIN", () => {
  assert.deepEqual(assignableRoles("ADMIN"), ["MANAGER", "STAFF"]);
  assert.equal(canAssignRole("ADMIN", "ADMIN"), false);
  assert.equal(canAssignRole("ADMIN", "OWNER"), false);
  assert.equal(canManageMembership("ADMIN", "ADMIN"), false);
  assert.equal(canManageMembership("ADMIN", "OWNER"), false);
});

test("un responsable ne peut gérer et attribuer que le rôle STAFF", () => {
  assert.deepEqual(assignableRoles("MANAGER"), ["STAFF"]);
  assert.deepEqual(manageableTargetRoles("MANAGER"), ["STAFF"]);
  assert.equal(canManageMembership("MANAGER", "MANAGER"), false);
  assert.equal(canManageMembership("MANAGER", "STAFF"), true);
});

test("un propriétaire peut gérer les autres propriétaires mais ne peut pas attribuer OWNER", () => {
  assert.equal(canManageMembership("OWNER", "OWNER"), true);
  assert.equal(canAssignRole("OWNER", "OWNER"), false);
  assert.deepEqual(assignableRoles("OWNER"), ["ADMIN", "MANAGER", "STAFF"]);
});


test("tous les rôles peuvent consulter le catalogue ; seuls les rôles autorisés peuvent le modifier", () => {
  for (const role of ["OWNER", "ADMIN", "MANAGER", "STAFF"] as const) {
    assert.equal(hasPermission(role, "products.read"), true);
  }
  for (const role of ["OWNER", "ADMIN", "MANAGER"] as const) {
    assert.equal(hasPermission(role, "products.create"), true);
    assert.equal(hasPermission(role, "products.update"), true);
  }
  assert.equal(hasPermission("STAFF", "products.create"), false);
  assert.equal(hasPermission("STAFF", "products.update"), false);
  assert.equal(hasPermission("OWNER", "products.archive"), true);
  assert.equal(hasPermission("ADMIN", "products.archive"), true);
  assert.equal(hasPermission("MANAGER", "products.archive"), false);
});

test("les droits clients respectent la hiérarchie des rôles",()=>{
 for(const role of ["OWNER","ADMIN","MANAGER","STAFF"] as const) assert.equal(hasPermission(role,"customers.read"),true);
 for(const role of ["OWNER","ADMIN","MANAGER"] as const){assert.equal(hasPermission(role,"customers.create"),true);assert.equal(hasPermission(role,"customers.update"),true);}
 assert.equal(hasPermission("STAFF","customers.create"),false);
 assert.equal(hasPermission("STAFF","customers.update"),false);
 assert.equal(hasPermission("MANAGER","customers.archive"),false);
 assert.equal(hasPermission("ADMIN","customers.archive"),true);
});

test("la gestion des salles est réservée aux rôles de gestion et la lecture est accessible au personnel",()=>{
 for(const role of ["OWNER","ADMIN","MANAGER"] as const){assert.equal(hasPermission(role,"dining.read"),true);assert.equal(hasPermission(role,"dining.manage"),true);}
 assert.equal(hasPermission("STAFF","dining.read"),true);
 assert.equal(hasPermission("STAFF","dining.manage"),false);
});

test("les droits cuisine du personnel restent séparés des droits de modification des commandes", () => {
  assert.equal(hasPermission("STAFF", "kitchen.read"), true);
  assert.equal(hasPermission("STAFF", "kitchen.manage"), true);
  assert.equal(hasPermission("STAFF", "orders.update"), false);
  assert.equal(hasPermission("STAFF", "orders.manage"), false);
  for (const role of ["OWNER", "ADMIN", "MANAGER"] as const) {
    assert.equal(hasPermission(role, "kitchen.read"), true);
    assert.equal(hasPermission(role, "kitchen.manage"), true);
  }
});
