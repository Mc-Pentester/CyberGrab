import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { listCommerceProducts, ProductSyncError } from "@/src/catalog/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const products = await listCommerceProducts({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id });
    return NextResponse.json({ products }, { headers: noStore });
  } catch (error) {
    if (error instanceof ProductSyncError) return NextResponse.json({ error: error.message }, { status: error.code === "FORBIDDEN" ? 403 : 400, headers: noStore });
    return NextResponse.json({ error: "Catalogue temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
