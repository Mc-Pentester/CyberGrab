import "server-only";

import argon2 from "argon2";

export const PASSWORD_MIN_CODE_POINTS = 12;
export const PASSWORD_MAX_CODE_POINTS = 128;

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function validatePassword(password: string): void {
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN_CODE_POINTS || length > PASSWORD_MAX_CODE_POINTS) {
    throw new Error(
      `Le mot de passe doit contenir entre ${PASSWORD_MIN_CODE_POINTS} et ${PASSWORD_MAX_CODE_POINTS} caractères.`,
    );
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  validatePassword(password);
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await argon2.verify(passwordHash, password, {
      type: argon2.argon2id,
    });
  } catch {
    return false;
  }
}

/**
 * Performs a password-hash operation when the account does not exist so that
 * unknown-email requests do not return immediately. A persistent rate limiter
 * is still required before exposing login over HTTP.
 */
export async function equalizeUnknownAccountTiming(password: string): Promise<void> {
  await argon2.hash(password, ARGON2_OPTIONS);
}
