import { MembershipRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import {
  createCommerceUser,
  listCommerceUsers,
  UserManagementError,
} from "@/src/auth/user-management";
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

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const users = await listCommerceUsers({
      userId: session.user.id,
      commerceId: session.commerce.id,
      membershipId: session.membership.id,
    });
    return NextResponse.json({ users }, { headers: noStore });
  } catch (error) {
    return failure(error);
  }
}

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
    const { email, displayName, password, role } = body;
    if (
      typeof email !== "string" ||
      typeof displayName !== "string" ||
      typeof password !== "string" ||
      !["ADMIN", "MANAGER", "STAFF"].includes(String(role))
    ) {
      return NextResponse.json({ error: "Informations utilisateur invalides." }, { status: 400, headers: noStore });
    }
    const user = await createCommerceUser(
      { userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id },
      { email, displayName, password, role: role as MembershipRole },
    );
    return NextResponse.json({ user }, { status: 201, headers: noStore });
  } catch (error) {
    return failure(error);
  }
}
