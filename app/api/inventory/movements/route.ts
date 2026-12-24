import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/auth/current-session";
import { InventoryError, listInventoryMovements } from "@/src/inventory/stock";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, max-age=0" };
export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers: noStore });
    const movements = await listInventoryMovements({ userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id });
    return NextResponse.json({ movements }, { headers: noStore });
  } catch (error) {
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.code === "FORBIDDEN" ? 403 : 400, headers: noStore });
    return NextResponse.json({ error: "Historique du stock temporairement indisponible." }, { status: 503, headers: noStore });
  }
}