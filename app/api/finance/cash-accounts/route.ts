import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  const [accounts, transactions] = await Promise.all([
    prisma.cashAccount.findMany({ where: { commerceId: session.commerce.id }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.cashTransaction.findMany({ where: { commerceId: session.commerce.id }, include: { cashAccount: { select: { name: true } } }, orderBy: { occurredAt: "desc" }, take: 100 })
  ]);
  const totals = await prisma.cashTransaction.groupBy({
    by: ["cashAccountId", "type"], where: { commerceId: session.commerce.id },
    _sum: { amount: true }
  });
  const result = accounts.map(account => {
    const income = totals.find(t => t.cashAccountId === account.id && t.type === "INCOME")?._sum.amount ?? new Prisma.Decimal(0);
    const expense = totals.find(t => t.cashAccountId === account.id && t.type === "EXPENSE")?._sum.amount ?? new Prisma.Decimal(0);
    return { ...account, openingBalance: account.openingBalance.toFixed(2), balance: account.openingBalance.plus(income).minus(expense).toFixed(2) };
  });
  return NextResponse.json({ accounts: result, transactions: transactions.map(t => ({ ...t, amount: t.amount.toFixed(2) })) }, { headers });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.manage")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Compte invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const currencyCode = typeof value.currencyCode === "string" ? value.currencyCode : "";
  const openingText = value.openingBalance === undefined || value.openingBalance === "" ? "0" : String(value.openingBalance);
  if (!name || name.length > 120 || !["HTG", "USD"].includes(currencyCode) || !/^\\d{1,12}(?:\\.\\d{1,2})?$/.test(openingText)) {
    return NextResponse.json({ error: "Nom, devise et solde initial valides requis." }, { status: 400, headers });
  }
  try {
    const account = await prisma.cashAccount.create({ data: {
      id: randomUUID(), commerceId: session.commerce.id, name, currencyCode,
      openingBalance: new Prisma.Decimal(openingText)
    }});
    await prisma.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id,
      action: "finance.cash_account.create", entityType: "cash_account", entityId: account.id,
      metadata: { name, currencyCode, openingBalance: openingText } } });
    return NextResponse.json({ account: { ...account, openingBalance: account.openingBalance.toFixed(2), balance: account.openingBalance.toFixed(2) } }, { status: 201, headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Création du compte impossible." }, { status: 400, headers });
  }
}
