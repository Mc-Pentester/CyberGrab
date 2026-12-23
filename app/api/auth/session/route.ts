import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveSession, SESSION_COOKIE_NAME } from "@/src/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json({ authenticated: false }, { headers });
    }

    const session = await resolveSession(token);
    if (!session) {
      const response = NextResponse.json({ authenticated: false }, { headers });
      response.cookies.set(SESSION_COOKIE_NAME, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
      return response;
    }

    return NextResponse.json({
      authenticated: true,
      user: session.user,
      commerce: session.commerce,
      membership: session.membership,
      expiresAt: session.expiresAt.toISOString(),
    }, { headers });
  } catch {
    return NextResponse.json(
      { error: "Service de session temporairement indisponible." },
      { status: 503, headers },
    );
  }
}
