import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.manage")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Données de rapprochement invalides." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const paymentId = typeof value.paymentId === "string" ? value.paymentId : "";
  const cashAccountId = typeof value.cashAccountId === "string" ? value.cashAccountId : "";
  if (!paymentId || !cashAccountId) return NextResponse.json({ error: "Paiement et compte requis." }, { status: 400, headers });
  try {
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', session.commerce.id);
      const account = await tx.cashAccount.findFirst({ where: { id: cashAccountId, commerceId: session.commerce.id, isActive: true } });
      if (!account) throw new Error("Compte de trésorerie introuvable ou inactif.");
      const payment = await tx.payment.findFirst({ where: { id: paymentId, commerceId: session.commerce.id, status: "CAPTURED" },
        include: { order: { select: { orderNumber: true } }, refunds: true, cashTransaction: true } });
      if (!payment) throw new Error("Encaissement introuvable.");
      if (payment.currencyCode !== account.currencyCode) throw new Error("La devise du compte ne correspond pas à celle du paiement.");
      if (payment.cashTransaction) {
        if (payment.cashAccountId !== account.id) throw new Error("Cet encaissement est déjà rapproché sur un autre compte.");
        return { duplicate: true, refundCount: 0 };
      }
      if (payment.cashAccountId && payment.cashAccountId !== account.id) throw new Error("Cet encaissement est déjà affecté à un autre compte.");
      await tx.payment.update({ where: { commerceId_id: { commerceId: session.commerce.id, id: payment.id } }, data: { cashAccountId: account.id } });
      await tx.cashTransaction.create({ data: { id: randomUUID(), commerceId: session.commerce.id, cashAccountId: account.id,
        paymentId: payment.id, type: "INCOME", amount: payment.amount, currencyCode: payment.currencyCode,
        description: "Encaissement commande " + payment.order.orderNumber, reference: payment.reference, occurredAt: payment.createdAt } });
      let refundCount = 0;
      for (const refund of payment.refunds) {
        const existing = await tx.cashTransaction.findFirst({ where: { commerceId: session.commerce.id, refundId: refund.id } });
        if (!existing) {
          await tx.cashTransaction.create({ data: { id: randomUUID(), commerceId: session.commerce.id, cashAccountId: account.id,
            refundId: refund.id, type: "EXPENSE", amount: refund.amount, currencyCode: payment.currencyCode,
            description: "Remboursement commande " + payment.order.orderNumber, reference: refund.reason, occurredAt: refund.createdAt } });
          refundCount++;
        }
      }
      await tx.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id,
        action: "finance.order_payment.reconciled", entityType: "payment", entityId: payment.id,
        metadata: { orderNumber: payment.order.orderNumber, cashAccountId: account.id, refundCount } } });
      return { duplicate: false, refundCount };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ reconciliation: result }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Rapprochement impossible." }, { status: 400, headers });
  }
}
