import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { PaymentMethod, Prisma } from "@prisma/client";
import { hasPermission } from "../auth/permissions";
import { prisma } from "../server/prisma";

export class SupplierPaymentError extends Error {
  constructor(message: string, public readonly code: "INVALID" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" = "INVALID") {
    super(message);
    this.name = "SupplierPaymentError";
  }
}

export async function recordSupplierInvoicePayment(input: {
  commerceId: string; userId: string; membershipId: string; invoiceId: string;
  cashAccountId: string; idempotencyKey: string; amount: Prisma.Decimal;
  method: PaymentMethod; reference?: string | null; paidAt: Date;
}) {
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey) || !input.amount.isPositive() ||
      input.amount.decimalPlaces() > 2 || !input.invoiceId || !input.cashAccountId) {
    throw new SupplierPaymentError("Données de paiement invalides.");
  }
  const payloadHash = createHash("sha256").update(JSON.stringify({
    invoiceId: input.invoiceId, cashAccountId: input.cashAccountId, amount: input.amount.toFixed(2),
    method: input.method, reference: input.reference ?? null, paidAt: input.paidAt.toISOString()
  })).digest("hex");

  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "commerces" WHERE "id" = $1 FOR UPDATE', input.commerceId);
      const membership = await tx.membership.findFirst({
        where: { id: input.membershipId, userId: input.userId, commerceId: input.commerceId,
          active: true, user: { disabledAt: null }, commerce: { status: "ACTIVE" } },
        select: { role: true }
      });
      if (!membership || !hasPermission(membership.role, "finance.manage")) {
        throw new SupplierPaymentError("Permission insuffisante.", "FORBIDDEN");
      }
      const previous = await tx.supplierInvoicePayment.findFirst({
        where: { commerceId: input.commerceId, idempotencyKey: input.idempotencyKey }
      });
      if (previous) {
        if (previous.payloadHash !== payloadHash) throw new SupplierPaymentError(
          "Cette clé de paiement existe déjà avec un contenu différent.", "CONFLICT");
        return { duplicate: true, paymentId: previous.id, invoiceId: previous.invoiceId, amount: previous.amount.toFixed(2) };
      }
      const invoice = await tx.supplierInvoice.findFirst({
        where: { id: input.invoiceId, commerceId: input.commerceId }
      });
      if (!invoice) throw new SupplierPaymentError("Facture fournisseur introuvable.", "NOT_FOUND");
      if (invoice.status === "VOIDED") throw new SupplierPaymentError("Une facture annulée ne peut pas être payée.");
      const account = await tx.cashAccount.findFirst({
        where: { id: input.cashAccountId, commerceId: input.commerceId, isActive: true }
      });
      if (!account) throw new SupplierPaymentError("Compte de trésorerie introuvable ou inactif.", "NOT_FOUND");
      if (account.currencyCode !== invoice.currencyCode) throw new SupplierPaymentError("La devise du compte ne correspond pas à celle de la facture.");
      const remaining = invoice.totalAmount.minus(invoice.paidAmount);
      if (input.amount.gt(remaining)) throw new SupplierPaymentError("Le paiement dépasse le solde restant dû.");
      const payment = await tx.supplierInvoicePayment.create({ data: {
        id: randomUUID(), commerceId: input.commerceId, invoiceId: invoice.id,
        cashAccountId: account.id, idempotencyKey: input.idempotencyKey, payloadHash,
        method: input.method, amount: input.amount, currencyCode: invoice.currencyCode,
        reference: input.reference ?? null, paidAt: input.paidAt, createdBy: input.userId
      }});
      await tx.cashTransaction.create({ data: {
        id: randomUUID(), commerceId: input.commerceId, cashAccountId: account.id,
        supplierPaymentId: payment.id, type: "EXPENSE", amount: input.amount,
        currencyCode: invoice.currencyCode,
        description: `Paiement facture fournisseur ${invoice.invoiceNumber}`,
        reference: input.reference ?? invoice.invoiceNumber, occurredAt: input.paidAt
      }});
      const paidAmount = invoice.paidAmount.plus(input.amount);
      const status = paidAmount.equals(invoice.totalAmount) ? "PAID" : "PARTIALLY_PAID";
      await tx.supplierInvoice.update({
        where: { commerceId_id: { commerceId: input.commerceId, id: invoice.id } },
        data: { paidAmount, status }
      });
      await tx.auditLog.create({ data: {
        commerceId: input.commerceId, actorId: input.userId,
        action: "finance.supplier_invoice.payment", entityType: "supplier_invoice",
        entityId: invoice.id,
        metadata: { invoiceNumber: invoice.invoiceNumber, paymentId: payment.id,
          amount: input.amount.toFixed(2), currencyCode: invoice.currencyCode,
          cashAccountId: account.id, status }
      }});
      return { duplicate: false, paymentId: payment.id, invoiceId: invoice.id,
        amount: input.amount.toFixed(2), paidAmount: paidAmount.toFixed(2), status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof SupplierPaymentError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new SupplierPaymentError("Ce paiement existe déjà.", "CONFLICT");
    }
    throw error;
  }
}
