import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { getCanonicalAppOrigin, validateSameOriginMutation } from "@/src/auth/request-security";
import { DiningQrError, getDiningTableQr, rotateDiningTableQr } from "@/src/dining/table-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

type Context = { params: Promise<{ tableId: string }> };

function diningQrErrorStatus(code: DiningQrError["code"]): number {
  switch (code) {
    case "FORBIDDEN": return 403;
    case "CONFIGURATION": return 503;
    case "NOT_FOUND": return 404;
    case "INVALID": return 400;
  }
}

export async function GET(request: Request, context: Context) {
  try {
    const origin = getCanonicalAppOrigin(request);
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
    const { tableId } = await context.params;
    const result = await getDiningTableQr({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id }, tableId);
    return NextResponse.json({ ...result, url: origin + "/table/" + encodeURIComponent(result.token) }, { headers });
  } catch (error) {
    if (error instanceof DiningQrError) return NextResponse.json({ error: error.message }, { status: diningQrErrorStatus(error.code), headers });
    return NextResponse.json({ error: "QR code temporairement indisponible." }, { status: 503, headers });
  }
}

export async function POST(request: Request, context: Context) {
  let origin: string;
  try { origin = getCanonicalAppOrigin(request); }
  catch { return NextResponse.json({ error: "Configuration de sécurité indisponible." }, { status: 503, headers }); }
  if (validateSameOriginMutation(request, origin)) return NextResponse.json({ error: "Requête inter-origine refusée." }, { status: 403, headers });
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
    const { tableId } = await context.params;
    const result = await rotateDiningTableQr({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id }, tableId);
    return NextResponse.json({ ...result, url: origin + "/table/" + encodeURIComponent(result.token) }, { headers });
  } catch (error) {
    if (error instanceof DiningQrError) return NextResponse.json({ error: error.message }, { status: diningQrErrorStatus(error.code), headers });
    return NextResponse.json({ error: "Rotation du QR code impossible." }, { status: 503, headers });
  }
}
