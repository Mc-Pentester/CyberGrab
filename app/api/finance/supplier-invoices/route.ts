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
  const invoices = await prisma.supplierInvoice.findMany({
    where: { commerceId: session.commerce.id },
    include: { supplier: { select: { id: true, name: true } },
      purchaseOrder: { select: { id: true, orderNumber: true } },
      payments: { include: { cashAccount: { select: { id: true, name: true } } }, orderBy: { paidAt: "desc" } } },
    orderBy: [{ dueAt: "asc" }, { issuedAt: "desc" }], take: 200
  });
  return NextResponse.json({ invoices: invoices.map(invoice => ({
    ...invoice, subtotal: invoice.subtotal.toFixed(2), taxAmount: invoice.taxAmount.toFixed(2),
    totalAmount: invoice.totalAmount.toFixed(2), paidAmount: invoice.paidAmount.toFixed(2),
    payments: invoice.payments.map(payment => ({ ...payment, amount: payment.amount.toFixed(2) }))
  })) }, { headers });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.manage")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Facture invalide." }, { status: 400, headers });
  const value = body as Record<string, unknown>;
  const supplierId = typeof value.supplierId === "string" ? value.supplierId : "";
  const invoiceNumber = typeof value.invoiceNumber === "string" ? value.invoiceNumber.trim() : "";
  const currencyCode = typeof value.currencyCode === "string" ? value.currencyCode : "";
  const purchaseOrderId = typeof value.purchaseOrderId === "string" && value.purchaseOrderId ? value.purchaseOrderId : null;
  const decimal = (v: unknown) => typeof v === "string" || typeof v === "number" ? new Prisma.Decimal(String(v)) : null;
  let subtotal: Prisma.Decimal | null, taxAmount: Prisma.Decimal | null;
  try { subtotal = decimal(value.subtotal); taxAmount = decimal(value.taxAmount ?? "0"); }
  catch { return NextResponse.json({ error: "Montants invalides." }, { status: 400, headers }); }
  if (!supplierId || !invoiceNumber || invoiceNumber.length > 80 || !["HTG", "USD"].includes(currencyCode) ||
      !subtotal || !taxAmount || !subtotal.isPositive() || taxAmount.isNegative() ||
      subtotal.decimalPlaces() > 2 || taxAmount.decimalPlaces() > 2) {
    return NextResponse.json({ error: "Fournisseur, numéro, devise et montants valides requis." }, { status: 400, headers });
  }
  const totalAmount = subtotal.plus(taxAmount);
  if (!totalAmount.isPositive()) return NextResponse.json({ error: "Le total doit être positif." }, { status: 400, headers });
  const issuedAt = value.issuedAt ? new Date(String(value.issuedAt)) : new Date();
  const dueAt = value.dueAt ? new Date(String(value.dueAt)) : null;
  if (!Number.isFinite(issuedAt.getTime()) || (dueAt && !Number.isFinite(dueAt.getTime()))) return NextResponse.json({ error: "Dates de facture invalides." }, { status: 400, headers });
  try {
    const invoice = await prisma.$transaction(async tx => {
      const supplier = await tx.supplier.findFirst({ where: { id: supplierId, commerceId: session.commerce.id, isActive: true } });
      if (!supplier) throw new Error("Fournisseur introuvable ou inactif.");
      if (purchaseOrderId) {
        const order = await tx.purchaseOrder.findFirst({ where: { id: purchaseOrderId, commerceId: session.commerce.id } });
        if (!order || order.supplierId !== supplierId || order.currencyCode !== currencyCode) throw new Error("La commande liée doit appartenir au même fournisseur et utiliser la même devise.");
        if (order.status === "DRAFT" || order.status === "CANCELLED") throw new Error("Une commande brouillon ou annulée ne peut pas être facturée.");
      }
      const created = await tx.supplierInvoice.create({ data: {
        id: randomUUID(), commerceId: session.commerce.id, supplierId, purchaseOrderId,
        invoiceNumber, currencyCode, subtotal, taxAmount, totalAmount,
        issuedAt, dueAt, notes: typeof value.notes === "string" ? value.notes.trim().slice(0,1000) : null,
        createdBy: session.user.id
      }, include: { supplier: { select: { id: true, name: true } }, purchaseOrder: { select: { id: true, orderNumber: true } } } });
      await tx.auditLog.create({ data: { commerceId: session.commerce.id, actorId: session.user.id,
        action: "finance.supplier_invoice.create", entityType: "supplier_invoice", entityId: created.id,
        metadata: { invoiceNumber, supplierId, purchaseOrderId, totalAmount: totalAmount.toFixed(2), currencyCode } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ invoice: { ...invoice, subtotal: invoice.subtotal.toFixed(2), taxAmount: invoice.taxAmount.toFixed(2), totalAmount: invoice.totalAmount.toFixed(2), paidAmount: invoice.paidAmount.toFixed(2) } }, { status: 201, headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Création de facture impossible." }, { status: 400, headers });
  }
}
