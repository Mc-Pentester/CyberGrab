import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { getCanonicalAppOrigin, isJsonRequest, readJsonObject, validateSameOriginMutation } from "@/src/auth/request-security";
import { parsePushRequest } from "@/src/sync/protocol";
import { applyOrderMutation, OrderError } from "@/src/orders/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  let origin: string;
  try { origin = getCanonicalAppOrigin(request); }
  catch { return NextResponse.json({ error: "Configuration de sécurité indisponible." }, { status: 503, headers: noStore }); }
  if (validateSameOriginMutation(request, origin)) return NextResponse.json({ error: "Requête inter-origine refusée." }, { status: 403, headers: noStore });
  if (!isJsonRequest(request)) return NextResponse.json({ error: "Content-Type application/json requis." }, { status: 415, headers: noStore });
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    let body: Record<string, unknown>;
    try { body = await readJsonObject(request, 13_000_000); }
    catch { return NextResponse.json({ error: "Corps JSON invalide ou trop volumineux." }, { status: 400, headers: noStore }); }
    let push;
    try { push = parsePushRequest(body); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Lot invalide." }, { status: 400, headers: noStore }); }
    if (push.mutations.some((mutation) => mutation.entity !== "order")) return NextResponse.json({ error: "Cette route accepte uniquement les mutations de commande." }, { status: 400, headers: noStore });
    const actor = { userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id };
    const results = [];
    for (const mutation of push.mutations) results.push(await applyOrderMutation(actor, push.deviceId, mutation));
    return NextResponse.json({ protocolVersion: push.protocolVersion, results }, { headers: noStore });
  } catch (error) {
    if (error instanceof OrderError) {
      const status = error.code === "FORBIDDEN" ? 403 : error.code === "CONFLICT" ? 409 : error.code === "NOT_FOUND" || error.code === "DEPENDENCY_MISSING" ? 404 : error.code === "CONFIGURATION" ? 503 : 400;
      return NextResponse.json({ error: error.message }, { status, headers: noStore });
    }
    return NextResponse.json({ error: "Synchronisation des commandes temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
