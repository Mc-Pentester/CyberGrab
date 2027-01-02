import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  const url = new URL(request.url);
  const now = new Date();
  const startText = url.searchParams.get("start");
  const endText = url.searchParams.get("end");
  const startAt = startText ? new Date(startText) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const endAt = endText ? new Date(endText) : now;
  const accountId = url.searchParams.get("accountId");
  if (!Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || startAt > endAt) return NextResponse.json({ error: "Période de rapport invalide." }, { status: 400, headers });
  const where: Prisma.CashTransactionWhereInput = { commerceId: session.commerce.id, occurredAt: { gte: startAt, lte: endAt }, ...(accountId ? { cashAccountId: accountId } : {}) };
  const [transactions, accounts, pendingPayments, grouped] = await Promise.all([
    prisma.cashTransaction.findMany({ where, include: { cashAccount: { select: { name: true } } }, orderBy: { occurredAt: "desc" }, take: 500 }),
    prisma.cashAccount.findMany({ where: { commerceId: session.commerce.id, isActive: true }, orderBy: { name: "asc" } }),
    prisma.payment.findMany({ where: { commerceId: session.commerce.id, status: "CAPTURED", cashTransaction: null },
      include: { order: { select: { orderNumber: true } }, refunds: true }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.cashTransaction.groupBy({ by: ["currencyCode", "type"], where, _sum: { amount: true } })
  ]);
  const currencies = new Set([...grouped.map(row => row.currencyCode), ...accounts.map(a => a.currencyCode)]);
  const summary = [...currencies].sort().map(currencyCode => {
    const income = grouped.find(row => row.currencyCode === currencyCode && row.type === "INCOME")?._sum.amount ?? new Prisma.Decimal(0);
    const expense = grouped.find(row => row.currencyCode === currencyCode && row.type === "EXPENSE")?._sum.amount ?? new Prisma.Decimal(0);
    return { currencyCode, revenue: income.toFixed(2), expenses: expense.toFixed(2), netCashResult: income.minus(expense).toFixed(2) };
  });
  return NextResponse.json({ period: { start: startAt.toISOString(), end: endAt.toISOString() }, summary,
    transactions: transactions.map(t => ({ ...t, amount: t.amount.toFixed(2) })),
    pendingPayments: pendingPayments.map(p => ({ id: p.id, orderNumber: p.order.orderNumber, amount: p.amount.toFixed(2),
      currencyCode: p.currencyCode, method: p.method, createdAt: p.createdAt.toISOString(), refundCount: p.refunds.length,
      refundTotal: p.refunds.reduce((sum, r) => sum.add(r.amount), new Prisma.Decimal(0)).toFixed(2) })),
    pendingCount: pendingPayments.length,
    note: "Résultat net de trésorerie (encaissements moins sorties), et non bénéfice comptable en droits constatés."
  }, { headers });
}
