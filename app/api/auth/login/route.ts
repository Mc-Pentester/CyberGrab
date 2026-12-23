import { NextResponse } from "next/server";
import {
  authenticateCredentials,
  InvalidCredentialsError,
  LoginRateLimitExceededError,
} from "@/src/auth/login";
import {
  getCanonicalAppOrigin,
  getTrustedClientIp,
  InvalidJsonBodyError,
  isJsonRequest,
  readJsonObject,
  RequestSecurityConfigurationError,
  validateSameOriginMutation,
} from "@/src/auth/request-security";
import {
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "@/src/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export async function POST(request: Request) {
  let expectedOrigin: string;
  try {
    expectedOrigin = getCanonicalAppOrigin(request);
  } catch {
    return noStoreJson({ error: "Configuration de sécurité indisponible." }, 503);
  }

  const securityFailure = validateSameOriginMutation(request, expectedOrigin);
  if (securityFailure) {
    return noStoreJson({ error: "Requête inter-origine refusée." }, 403);
  }

  if (!isJsonRequest(request)) {
    return noStoreJson({ error: "Content-Type application/json requis." }, 415);
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonObject(request);
  } catch (error) {
    if (error instanceof InvalidJsonBodyError) {
      return noStoreJson({ error: "Corps JSON invalide ou trop volumineux." }, 400);
    }
    return noStoreJson({ error: "Requête invalide." }, 400);
  }

  const { email, password, commerceSlug } = body;
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    typeof commerceSlug !== "string" ||
    email.length > 254 ||
    password.length > 1024 ||
    commerceSlug.length > 64
  ) {
    return noStoreJson({ error: "Identifiants invalides." }, 400);
  }

  let clientIp: string;
  try {
    clientIp = getTrustedClientIp(request);
  } catch (error) {
    if (error instanceof RequestSecurityConfigurationError) {
      return noStoreJson({ error: "Configuration réseau de sécurité indisponible." }, 503);
    }
    return noStoreJson({ error: "Requête invalide." }, 400);
  }

  try {
    const authenticated = await authenticateCredentials({
      email,
      password,
      commerceSlug,
      clientIp,
    });

    const response = noStoreJson({
      authenticated: true,
      user: authenticated.user,
      commerce: authenticated.commerce,
      membership: authenticated.membership,
      expiresAt: authenticated.expiresAt.toISOString(),
    });

    response.cookies.set(SESSION_COOKIE_NAME, authenticated.token, {
      ...getSessionCookieOptions(),
      expires: authenticated.expiresAt,
    });
    return response;
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      return noStoreJson({ error: "Identifiants invalides ou accès au commerce indisponible." }, 401);
    }
    if (error instanceof LoginRateLimitExceededError) {
      const response = noStoreJson(
        { error: "Trop de tentatives. Réessayez plus tard." },
        429,
      );
      response.headers.set("Retry-After", String(error.retryAfterSeconds));
      return response;
    }
    return noStoreJson({ error: "Service d'authentification temporairement indisponible." }, 503);
  }
}
