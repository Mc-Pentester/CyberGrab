import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { pullCommerceProductChanges, ProductSyncError } from "@/src/catalog/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET(request: Request) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const url = new URL(request.url);
    const cursor = url.searchParams.get("cursor");
    const rawLimit = url.searchParams.get("limit") ?? "100";
    if (!/^\\d{1,3}$/.test(rawLimit)) return NextResponse.json({ error: "Limite invalide." }, { status: 400, headers: noStore });
    const result = await pullCommerceProductChanges({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id }, cursor, Number(rawLimit));
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    if (error instanceof ProductSyncError) return NextResponse.json({ error: error.message }, { status: error.code === "CONFIGURATION" ? 503 : error.code === "FORBIDDEN" ? 403 : 400, headers: noStore });
    return NextResponse.json({ error: "Synchronisation catalogue temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
