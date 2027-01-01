import "server-only";

import { MembershipRole } from "@prisma/client";

export type Permission =
  | "users.read"
  | "users.create"
  | "users.update"
  | "users.deactivate"
  | "audit.read"
  | "products.read"
  | "products.create"
  | "products.update"
  | "products.archive"
  | "inventory.read"
  | "inventory.adjust"
  | "inventory.count"
  | "customers.read"
  | "customers.create"
  | "customers.update"
  | "customers.archive"
  | "orders.read"
  | "orders.create"
  | "orders.update"
  | "orders.manage"
  | "payments.read"
  | "payments.create"
  | "payments.refund"
  | "finance.read"
  | "finance.manage"
  | "dining.read"
  | "dining.manage"
  | "kitchen.read"
  | "kitchen.manage";

const ROLE_PERMISSIONS: Record<MembershipRole, readonly Permission[]> = {
  OWNER: ["users.read", "users.create", "users.update", "users.deactivate", "audit.read", "products.read", "products.create", "products.update", "products.archive", "inventory.read", "inventory.adjust", "inventory.count", "customers.read", "customers.create", "customers.update", "customers.archive", "orders.read", "orders.create", "orders.update", "orders.manage", "payments.read", "payments.create", "payments.refund", "finance.read", "finance.manage", "dining.read", "dining.manage", "kitchen.read", "kitchen.manage"],
  ADMIN: ["users.read", "users.create", "users.update", "users.deactivate", "audit.read", "products.read", "products.create", "products.update", "products.archive", "inventory.read", "inventory.adjust", "inventory.count", "customers.read", "customers.create", "customers.update", "customers.archive", "orders.read", "orders.create", "orders.update", "orders.manage", "payments.read", "payments.create", "payments.refund", "finance.read", "finance.manage", "dining.read", "dining.manage", "kitchen.read", "kitchen.manage"],
  MANAGER: ["users.read", "users.create", "users.update", "users.deactivate", "products.read", "products.create", "products.update", "inventory.read", "inventory.adjust", "inventory.count", "customers.read", "customers.create", "customers.update", "orders.read", "orders.create", "orders.update", "payments.read", "payments.create", "finance.read", "finance.manage", "dining.read", "dining.manage", "kitchen.read", "kitchen.manage"],
  STAFF: ["products.read", "inventory.read", "customers.read", "orders.read", "orders.create", "payments.read", "payments.create", "dining.read", "kitchen.read", "kitchen.manage"],
};

export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAssignRole(actorRole: MembershipRole, targetRole: MembershipRole): boolean {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "MANAGER" || targetRole === "STAFF";
  if (actorRole === "MANAGER") return targetRole === "STAFF";
  return false;
}

export function canManageMembership(
  actorRole: MembershipRole,
  targetRole: MembershipRole,
): boolean {
  if (targetRole === "OWNER") return actorRole === "OWNER";
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "MANAGER" || targetRole === "STAFF";
  if (actorRole === "MANAGER") return targetRole === "STAFF";
  return false;
}

export function assignableRoles(actorRole: MembershipRole): MembershipRole[] {
  return (["ADMIN", "MANAGER", "STAFF"] as const)
    .filter((role) => canAssignRole(actorRole, role));
}

export function manageableTargetRoles(actorRole: MembershipRole): MembershipRole[] {
  if (actorRole === "OWNER") return ["OWNER", "ADMIN", "MANAGER", "STAFF"];
  if (actorRole === "ADMIN") return ["MANAGER", "STAFF"];
  if (actorRole === "MANAGER") return ["STAFF"];
  return [];
}
