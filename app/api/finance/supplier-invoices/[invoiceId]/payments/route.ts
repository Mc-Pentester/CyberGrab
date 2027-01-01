import { NextResponse } from "next/server";
import { PaymentMethod, Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { recordSupplierInvoicePayment, SupplierPaymentError } from "@/src/finance/supplier-payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };
const methods = new Set<PaymentMethod>(["CASH", "CARD", "BANK_TRANSFER", "MOBILE_MONEY", "OTHER"]);

export async function POST(request: Request, context: { params: Promise<{ invoiceId: string }> }) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.manage")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  const { invoiceId } = await context.params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Paiement invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const amountText = typeof value.amount === "string" || typeof value.amount === "number" ? String(value.amount) : "";
  if (!/^\\d{1,10}(?:\\.\\d{1,2})?$/.test(amountText) || typeof value.cashAccountId !== "string" ||
      typeof value.idempotencyKey !== "string" || typeof value.method !== "string" || !methods.has(value.method as PaymentMethod)) {
    return NextResponse.json({ error: "Montant, compte, clé d’idempotence et mode de paiement valides requis." }, { status: 400, headers });
  }
  const paidAt = value.paidAt ? new Date(String(value.paidAt)) : new Date();
  if (!Number.isFinite(paidAt.getTime())) return NextResponse.json({ error: "Date de paiement invalide." }, { status: 400, headers });
  try {
    const result = await recordSupplierInvoicePayment({
      commerceId: session.commerce.id, userId: session.user.id, membershipId: session.membership.id,
      invoiceId, cashAccountId: value.cashAccountId, idempotencyKey: value.idempotencyKey,
      amount: new Prisma.Decimal(amountText), method: value.method as PaymentMethod,
      reference: typeof value.reference === "string" ? value.reference.trim().slice(0,120) : null, paidAt
    });
    return NextResponse.json({ payment: result }, { status: result.duplicate ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof SupplierPaymentError && error.code === "NOT_FOUND") return NextResponse.json({ error: error.message }, { status: 404, headers });
    if (error instanceof SupplierPaymentError && error.code === "FORBIDDEN") return NextResponse.json({ error: error.message }, { status: 403, headers });
    if (error instanceof SupplierPaymentError && error.code === "CONFLICT") return NextResponse.json({ error: error.message }, { status: 409, headers });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Paiement impossible." }, { status: 400, headers });
  }
}
