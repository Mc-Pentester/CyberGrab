import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { listKitchenOrders, OrderError } from "@/src/orders/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const orders = await listKitchenOrders({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id });
    return NextResponse.json({ orders }, { headers: noStore });
  } catch (error) {
    if (error instanceof OrderError) return NextResponse.json({ error: error.message }, { status: error.code === "FORBIDDEN" ? 403 : 400, headers: noStore });
    return NextResponse.json({ error: "Lecture de la cuisine temporairement indisponible." }, { status: 503, headers: noStore });
  }
}
