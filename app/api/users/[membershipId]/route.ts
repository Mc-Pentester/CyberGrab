import { MembershipRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { updateCommerceMembership, UserManagementError } from "@/src/auth/user-management";
import {
  getCanonicalAppOrigin,
  isJsonRequest,
  readJsonObject,
  validateSameOriginMutation,
} from "@/src/auth/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

function failure(error: unknown) {
  if (error instanceof UserManagementError) {
    const status = error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" ? 409 : 400;
    return NextResponse.json({ error: error.message }, { status, headers: noStore });
  }
  return NextResponse.json({ error: "Service utilisateurs temporairement indisponible." }, { status: 503, headers: noStore });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ membershipId: string }> },
) {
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
    const input: { role?: MembershipRole; active?: boolean } = {};
    if (body.role !== undefined) {
      if (!["ADMIN", "MANAGER", "STAFF"].includes(String(body.role))) {
        return NextResponse.json({ error: "Rôle invalide." }, { status: 400, headers: noStore });
      }
      input.role = body.role as MembershipRole;
    }
    if (body.active !== undefined) {
      if (typeof body.active !== "boolean") {
        return NextResponse.json({ error: "État du compte invalide." }, { status: 400, headers: noStore });
      }
      input.active = body.active;
    }
    const { membershipId } = await context.params;
    const updated = await updateCommerceMembership(
      { userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id },
      membershipId,
      input,
    );
    return NextResponse.json({ membership: updated }, { headers: noStore });
  } catch (error) {
    return failure(error);
  }
}
