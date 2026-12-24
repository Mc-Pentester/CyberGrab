import { NextResponse } from "next/server";
import { hashPassword, validatePassword, verifyPassword } from "@/src/auth/password";
import { getCurrentSession } from "@/src/auth/current-session";
import { prisma } from "@/src/server/prisma";
import { SessionStatus } from "@prisma/client";
import {
  getCanonicalAppOrigin,
  isJsonRequest,
  readJsonObject,
  validateSameOriginMutation,
} from "@/src/auth/request-security";
import { SESSION_COOKIE_NAME } from "@/src/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  let origin: string;
  try {
    origin = getCanonicalAppOrigin(request);
  } catch {
    return NextResponse.json({ error: "Configuration de sécurité indisponible." }, { status: 503, headers: noStore });
  }
  if (validateSameOriginMutation(request, origin)) {
    return NextResponse.json({ error: "Requête inter-origine refusée." }, { status: 403, headers: noStore });
  }
  if (!isJsonRequest(request)) {
    return NextResponse.json({ error: "Content-Type application/json requis." }, { status: 415, headers: noStore });
  }

  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    let body: Record<string, unknown>;
    try { body = await readJsonObject(request); } catch {
      return NextResponse.json({ error: "Corps JSON invalide ou trop volumineux." }, { status: 400, headers: noStore });
    }
    if (typeof body.currentPassword !== "string" || body.currentPassword.length > 1024 || typeof body.newPassword !== "string") {
      return NextResponse.json({ error: "Mot de passe invalide." }, { status: 400, headers: noStore });
    }
    validatePassword(body.newPassword);
    if (body.currentPassword === body.newPassword) {
      return NextResponse.json({ error: "Le nouveau mot de passe doit être différent de l'actuel." }, { status: 400, headers: noStore });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { passwordHash: true },
    });
    if (!user || !(await verifyPassword(user.passwordHash, body.currentPassword))) {
      return NextResponse.json({ error: "Mot de passe actuel incorrect." }, { status: 400, headers: noStore });
    }

    const nextHash = await hashPassword(body.newPassword);
    await prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({
        where: { id: session.user.id, passwordHash: user.passwordHash, disabledAt: null },
        data: { passwordHash: nextHash },
      });
      if (changed.count !== 1) throw new Error("PASSWORD_CHANGED_CONCURRENTLY");

      await tx.session.updateMany({
        where: { userId: session.user.id, status: SessionStatus.ACTIVE },
        data: { status: SessionStatus.REVOKED, revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          commerceId: session.commerce.id,
          actorId: session.user.id,
          action: "user.password.change",
          entityType: "user",
          entityId: session.user.id,
          metadata: { sessionsRevoked: true },
        },
      });
    });

    const response = NextResponse.json({
      changed: true,
      authenticated: false,
      message: "Mot de passe modifié. Reconnectez-vous sur vos appareils.",
    }, { headers: noStore });
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    if (error instanceof Error && error.message === "PASSWORD_CHANGED_CONCURRENTLY") {
      return NextResponse.json({ error: "Le mot de passe a été modifié entre-temps. Reconnectez-vous." }, { status: 409, headers: noStore });
    }
    if (error instanceof Error && /entre 12 et 128/.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: noStore });
    }
    return NextResponse.json({ error: "Service de changement de mot de passe temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
