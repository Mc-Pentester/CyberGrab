import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getCanonicalAppOrigin,
  RequestSecurityConfigurationError,
  validateSameOriginMutation,
} from "@/src/auth/request-security";
import { revokeSession, SESSION_COOKIE_NAME } from "@/src/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let expectedOrigin: string;
  try {
    expectedOrigin = getCanonicalAppOrigin(request);
  } catch {
    return NextResponse.json(
      { error: "Configuration de sécurité indisponible." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  if (validateSameOriginMutation(request, expectedOrigin)) {
    return NextResponse.json(
      { error: "Requête inter-origine refusée." },
      { status: 403, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) await revokeSession(token);

    const response = NextResponse.json({ authenticated: false }, { headers });
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch {
    return NextResponse.json(
      { error: "Déconnexion temporairement indisponible." },
      { status: 503, headers },
    );
  }
}
