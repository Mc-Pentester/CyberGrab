import "server-only";

import { isIP } from "node:net";

const TRUSTED_IP_HEADERS = new Set([
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip",
]);

export class RequestSecurityConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestSecurityConfigurationError";
  }
}

export function getCanonicalAppOrigin(request: Request): string {
  const configured = process.env.APP_ORIGIN?.trim();
  if (!configured && process.env.NODE_ENV === "production") {
    throw new RequestSecurityConfigurationError("APP_ORIGIN doit être configuré en production.");
  }

  const candidate = configured || new URL(request.url).origin;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new RequestSecurityConfigurationError("APP_ORIGIN est invalide.");
  }

  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw new RequestSecurityConfigurationError("APP_ORIGIN doit être une origine HTTP(S) sans chemin.");
  }

  return parsed.origin;
}

/** Strict browser mutation guard: an exact Origin is mandatory; cross-site Fetch Metadata is rejected. */
export function validateSameOriginMutation(
  request: Request,
  expectedOrigin: string,
): "origin" | "fetch-metadata" | null {
  const origin = request.headers.get("origin");
  if (!origin) return "origin";

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return "origin";
  }

  if (
    parsedOrigin.origin !== expectedOrigin ||
    parsedOrigin.username ||
    parsedOrigin.password ||
    parsedOrigin.pathname !== "/" ||
    parsedOrigin.search ||
    parsedOrigin.hash
  ) {
    return "origin";
  }

  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return "fetch-metadata";
  }

  return null;
}

export function isJsonRequest(request: Request): boolean {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

/**
 * Trust only a single IP value injected by a configured ingress that strips any
 * client-supplied copy of that header. Never parse X-Forwarded-For.
 */
export function getTrustedClientIp(request: Request): string {
  const configuredHeader = process.env.TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();

  if (!configuredHeader) {
    if (process.env.NODE_ENV !== "production") return "127.0.0.1";
    throw new RequestSecurityConfigurationError(
      "TRUSTED_CLIENT_IP_HEADER doit être configuré derrière un proxy de confiance.",
    );
  }

  if (!TRUSTED_IP_HEADERS.has(configuredHeader)) {
    throw new RequestSecurityConfigurationError("TRUSTED_CLIENT_IP_HEADER n'est pas autorisé.");
  }

  const rawIp = request.headers.get(configuredHeader)?.trim();
  if (!rawIp || rawIp.includes(",") || isIP(rawIp) === 0) {
    throw new RequestSecurityConfigurationError("L'ingress n'a pas fourni une adresse IP cliente valide.");
  }

  if (isIP(rawIp) === 6) {
    return new URL(`http://[${rawIp}]/`).hostname.slice(1, -1);
  }
  return rawIp;
}

export class InvalidJsonBodyError extends Error {
  constructor() {
    super("Corps JSON invalide ou trop volumineux.");
    this.name = "InvalidJsonBodyError";
  }
}

export async function readJsonObject(
  request: Request,
  maxBytes = 16_384,
): Promise<Record<string, unknown>> {
  if (!request.body) throw new InvalidJsonBodyError();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new InvalidJsonBodyError();
      }
      chunks.push(value);
    }
  } catch {
    throw new InvalidJsonBodyError();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new InvalidJsonBodyError();
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new InvalidJsonBodyError();
  }
}
