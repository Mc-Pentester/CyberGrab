import "server-only";

import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { Prisma } from "@prisma/client";
import { prisma } from "../server/prisma";

export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ACCOUNT_MAX_ATTEMPTS = 5;
export const LOGIN_IP_MAX_ATTEMPTS = 20;

type RateLimitScope = "account" | "ip";
type BucketResult = { attempts: number; windowStartedAt: Date };

export type LoginRateLimitResult = {
  allowed: boolean;
  limitedBy: RateLimitScope | null;
  retryAfterSeconds: number;
  accountAttempts: number;
  ipAttempts: number;
};

function hashIdentifier(scope: RateLimitScope, identifier: string, secret: string): string {
  if (Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("LOGIN_RATE_LIMIT_SECRET doit contenir au moins 32 octets.");
  }
  const normalized = identifier.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new Error("Identifiant de limitation invalide.");
  }
  return createHmac("sha256", secret)
    .update(scope, "utf8")
    .update("\0", "utf8")
    .update(normalized, "utf8")
    .digest("hex");
}

async function consumeBucket(
  tx: Prisma.TransactionClient,
  keyHash: string,
  windowMs: number,
  now: Date,
): Promise<BucketResult> {
  const windowFloor = new Date(now.getTime() - windowMs);
  const expiresAt = new Date(now.getTime() + windowMs);
  const sql = [
    'INSERT INTO "login_rate_limits" ("key_hash", "window_started_at", "attempts", "expires_at", "updated_at")',
    "VALUES ($1, $2, 1, $3, $2)",
    'ON CONFLICT ("key_hash") DO UPDATE SET',
    '"attempts" = CASE WHEN "login_rate_limits"."window_started_at" <= $4 THEN 1 ELSE "login_rate_limits"."attempts" + 1 END,',
    '"window_started_at" = CASE WHEN "login_rate_limits"."window_started_at" <= $4 THEN $2 ELSE "login_rate_limits"."window_started_at" END,',
    '"expires_at" = CASE WHEN "login_rate_limits"."window_started_at" <= $4 THEN $3 ELSE "login_rate_limits"."expires_at" END,',
    '"updated_at" = $2',
    'RETURNING "attempts", "window_started_at" AS "windowStartedAt"',
  ].join(" ");
  const rows = await tx.$queryRawUnsafe<BucketResult[]>(sql, keyHash, now, expiresAt, windowFloor);
  if (!rows[0]) throw new Error("Impossible de mettre à jour le compteur de connexion.");
  return rows[0];
}

/**
 * Consumes account and client-IP buckets in one PostgreSQL transaction.
 * The caller MUST provide the client IP obtained from a trusted ingress/proxy.
 * This function deliberately does not inspect forwarded HTTP headers.
 */
export async function consumeLoginAttemptLimits(input: {
  accountIdentifier: string;
  clientIp: string;
  secret?: string;
  now?: Date;
  accountLimit?: number;
  ipLimit?: number;
  windowMs?: number;
}): Promise<LoginRateLimitResult> {
  const secret = input.secret ?? process.env.LOGIN_RATE_LIMIT_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("LOGIN_RATE_LIMIT_SECRET est absent ou trop court.");
  }

  const now = input.now ?? new Date();
  const windowMs = input.windowMs ?? LOGIN_RATE_LIMIT_WINDOW_MS;
  const accountLimit = input.accountLimit ?? LOGIN_ACCOUNT_MAX_ATTEMPTS;
  const ipLimit = input.ipLimit ?? LOGIN_IP_MAX_ATTEMPTS;
  if (
    !Number.isSafeInteger(windowMs) || windowMs < 1_000 ||
    !Number.isSafeInteger(accountLimit) || accountLimit < 1 ||
    !Number.isSafeInteger(ipLimit) || ipLimit < 1 ||
    Number.isNaN(now.getTime())
  ) {
    throw new Error("Configuration de limitation de connexion invalide.");
  }

  const clientIp = input.clientIp.trim();
  if (isIP(clientIp) === 0) throw new Error("Adresse IP cliente invalide.");
  const canonicalClientIp = isIP(clientIp) === 6
    ? new URL(`http://[${clientIp}]/`).hostname.slice(1, -1)
    : clientIp;
  const accountKey = hashIdentifier("account", input.accountIdentifier, secret);
  const ipKey = hashIdentifier("ip", canonicalClientIp, secret);

  return prisma.$transaction(async (tx) => {
    const account = await consumeBucket(tx, accountKey, windowMs, now);
    const ip = await consumeBucket(tx, ipKey, windowMs, now);
    const accountBlocked = account.attempts > accountLimit;
    const ipBlocked = ip.attempts > ipLimit;
    const retryAt = Math.max(
      accountBlocked ? account.windowStartedAt.getTime() + windowMs : 0,
      ipBlocked ? ip.windowStartedAt.getTime() + windowMs : 0,
    );

    return {
      allowed: !accountBlocked && !ipBlocked,
      limitedBy: accountBlocked ? "account" : ipBlocked ? "ip" : null,
      retryAfterSeconds: accountBlocked || ipBlocked
        ? Math.max(1, Math.ceil((retryAt - now.getTime()) / 1000))
        : 0,
      accountAttempts: account.attempts,
      ipAttempts: ip.attempts,
    };
  });
}

/** Deletes at most batchSize expired buckets; suitable for a scheduled cleanup job. */
export async function pruneExpiredLoginRateLimits(batchSize = 500): Promise<number> {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5_000) {
    throw new Error("Taille de nettoyage invalide.");
  }
  const sql = [
    "WITH expired AS (",
    'SELECT "key_hash" FROM "login_rate_limits"',
    'WHERE "expires_at" <= NOW() ORDER BY "expires_at"',
    "LIMIT $1 FOR UPDATE SKIP LOCKED",
    ")",
    'DELETE FROM "login_rate_limits" AS buckets USING expired',
    'WHERE buckets."key_hash" = expired."key_hash"',
    'RETURNING buckets."key_hash" AS "keyHash"',
  ].join(" ");
  const deleted = await prisma.$queryRawUnsafe<Array<{ keyHash: string }>>(sql, batchSize);
  return deleted.length;
}
