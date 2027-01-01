import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { receivePurchaseOrder, PurchaseReceiptError } from "@/src/inventory/purchase-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "inventory.adjust")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });

  const { orderId } = await context.params;
  if (!orderId || orderId.length > 128) return NextResponse.json({ error: "Commande invalide." }, { status: 400, headers });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Réception invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const idempotencyKey = typeof value.idempotencyKey === "string" ? value.idempotencyKey.trim() : "";
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey) || !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 100) {
    return NextResponse.json({ error: "Une clé d’idempotence et au moins une ligne sont requises." }, { status: 400, headers });
  }

  const seen = new Set<string>();
  const lines: Array<{ lineId: string; quantity: Prisma.Decimal }> = [];
  try {
    for (const raw of value.lines) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Ligne de réception invalide.");
      const line = raw as Record<string, unknown>;
      const lineId = typeof line.lineId === "string" ? line.lineId.trim() : "";
      const quantityText = typeof line.quantity === "string" || typeof line.quantity === "number" ? String(line.quantity) : "";
      if (!lineId || lineId.length > 128 || seen.has(lineId) || !/^\d{1,11}(?:\.\d{1,3})?$/.test(quantityText)) {
        throw new Error("Chaque ligne doit avoir un identifiant distinct et une quantité positive valide.");
      }
      const quantity = new Prisma.Decimal(quantityText);
      if (!quantity.isPositive()) throw new Error("La quantité reçue doit être supérieure à zéro.");
      seen.add(lineId);
      lines.push({ lineId, quantity });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Lignes invalides." }, { status: 400, headers });
  }

  try {
    const result = await receivePurchaseOrder(
      { userId: session.user.id, commerceId: session.commerce.id, membershipId: session.membership.id },
      orderId, idempotencyKey, lines
    );
    return NextResponse.json({ receipt: result }, { status: result.duplicate ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof PurchaseReceiptError && error.code === "CONFLICT") return NextResponse.json({ error: error.message }, { status: 409, headers });
    if (error instanceof PurchaseReceiptError && error.code === "NOT_FOUND") return NextResponse.json({ error: error.message }, { status: 404, headers });
    if (error instanceof PurchaseReceiptError && error.code === "FORBIDDEN") return NextResponse.json({ error: error.message }, { status: 403, headers });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Réception impossible." }, { status: 400, headers });
  }
}
