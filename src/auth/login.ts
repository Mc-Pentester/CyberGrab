import "server-only";

import { CommerceStatus, MembershipRole } from "@prisma/client";
import {
  equalizeUnknownAccountTiming,
  normalizeEmail,
  verifyPassword,
} from "./password";
import { consumeLoginAttemptLimits } from "./rate-limit";
import { createSession } from "./session";
import { prisma } from "../server/prisma";

export type AuthenticatedSession = {
  token: string;
  expiresAt: Date;
  user: {
    id: string;
    email: string;
    displayName: string;
  };
  commerce: {
    id: string;
    name: string;
    slug: string;
  };
  membership: {
    id: string;
    role: MembershipRole;
  };
};

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Identifiants invalides ou accès au commerce indisponible.");
    this.name = "InvalidCredentialsError";
  }
}

export class LoginRateLimitExceededError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Trop de tentatives de connexion. Réessayez plus tard.");
    this.name = "LoginRateLimitExceededError";
  }
}

export async function authenticateCredentials(input: {
  email: string;
  password: string;
  commerceSlug: string;
  /** Canonical client IP supplied by a trusted ingress, never raw forwarded headers. */
  clientIp: string;
}): Promise<AuthenticatedSession> {
  const email = normalizeEmail(input.email);
  const rateLimit = await consumeLoginAttemptLimits({
    accountIdentifier: (email || "<empty>").slice(0, 254),
    clientIp: input.clientIp,
  });
  if (!rateLimit.allowed) {
    throw new LoginRateLimitExceededError(rateLimit.retryAfterSeconds);
  }

  const commerceSlug = input.commerceSlug.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !input.password ||
    input.password.length > 1024 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(commerceSlug)
  ) {
    throw new InvalidCredentialsError();
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      displayName: true,
      disabledAt: true,
      memberships: {
        where: {
          active: true,
          commerce: { status: CommerceStatus.ACTIVE },
        },
        select: {
          id: true,
          commerceId: true,
          role: true,
          commerce: {
            select: { id: true, name: true, slug: true },
          },
        },
      },
    },
  });

  if (!user) {
    await equalizeUnknownAccountTiming(input.password);
    throw new InvalidCredentialsError();
  }

  const passwordIsValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordIsValid || user.disabledAt) {
    throw new InvalidCredentialsError();
  }

  const membership = user.memberships.find(
    (candidate) => candidate.commerce.slug === commerceSlug,
  );
  if (!membership) {
    throw new InvalidCredentialsError();
  }

  const created = await createSession({
    userId: user.id,
    commerceId: membership.commerceId,
    membershipId: membership.id,
  });

  return {
    token: created.token,
    expiresAt: created.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    },
    commerce: {
      id: membership.commerce.id,
      name: membership.commerce.name,
      slug: membership.commerce.slug,
    },
    membership: {
      id: membership.id,
      role: membership.role,
    },
  };
}
