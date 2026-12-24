import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { listCommerceOrders, OrderError } from "@/src/orders/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const orders = await listCommerceOrders({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id });
    return NextResponse.json({ orders }, { headers: noStore });
  } catch (error) {
    if (error instanceof OrderError) return NextResponse.json({ error: error.message }, { status: error.code === "FORBIDDEN" ? 403 : error.code === "CONFIGURATION" ? 503 : 400, headers: noStore });
    return NextResponse.json({ error: "Lecture des commandes temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
