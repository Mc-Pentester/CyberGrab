import "server-only";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "../../src/server/prisma";
import { recordSupplierInvoicePayment, SupplierPaymentError } from "../../src/finance/supplier-payments";

const commerceIds: string[] = [];
const userIds: string[] = [];
async function setup(label: string) {
  const suffix = randomUUID();
  const commerce = await prisma.commerce.create({ data: { name: label, slug: "supplier-finance-" + suffix } });
  commerceIds.push(commerce.id);
  const user = await prisma.user.create({ data: { email: suffix + "@finance.test", displayName: "Finance test", passwordHash: "not-used" } });
  userIds.push(user.id);
  const membership = await prisma.membership.create({ data: { commerceId: commerce.id, userId: user.id, role: "OWNER" } });
  const supplier = await prisma.supplier.create({ data: { id: randomUUID(), commerceId: commerce.id, name: "Supplier " + suffix.slice(0,8) } });
  const account = await prisma.cashAccount.create({ data: { id: randomUUID(), commerceId: commerce.id, name: "Caisse " + suffix.slice(0,8), currencyCode: "HTG", openingBalance: "1000" } });
  const invoice = await prisma.supplierInvoice.create({ data: {
    id: randomUUID(), commerceId: commerce.id, supplierId: supplier.id, invoiceNumber: "INV-" + suffix.slice(0,8),
    currencyCode: "HTG", subtotal: "1000", taxAmount: "100", totalAmount: "1100", issuedAt: new Date(),
    createdBy: user.id
  }});
  return { commerceId: commerce.id, userId: user.id, membershipId: membership.id, invoiceId: invoice.id, accountId: account.id };
}
const payment = (data: Awaited<ReturnType<typeof setup>>, amount: string, key: string) => recordSupplierInvoicePayment({
  commerceId: data.commerceId, userId: data.userId, membershipId: data.membershipId,
  invoiceId: data.invoiceId, cashAccountId: data.accountId, idempotencyKey: key,
  amount: new Prisma.Decimal(amount), method: "BANK_TRANSFER" as PaymentMethod, reference: "VIR-TEST", paidAt: new Date("2027-01-01T00:00:00.000Z")
});
after(async () => {
  if (commerceIds.length) {
    await prisma.cashTransaction.deleteMany({ where: { commerceId: { in: commerceIds } } });
    await prisma.supplierInvoicePayment.deleteMany({ where: { commerceId: { in: commerceIds } } });
    await prisma.supplierInvoice.deleteMany({ where: { commerceId: { in: commerceIds } } });
    await prisma.cashAccount.deleteMany({ where: { commerceId: { in: commerceIds } } });
    await prisma.commerce.deleteMany({ where: { id: { in: commerceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test("paiements partiels puis complets mettent à jour dette et trésorerie", async () => {
  const data = await setup("Paiements partiels");
  const first = await payment(data, "400", "supplier-pay-0001");
  assert.equal(first.status, "PARTIALLY_PAID");
  let invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: data.invoiceId } });
  assert.equal(invoice.paidAmount.toFixed(2), "400.00");
  const second = await payment(data, "700", "supplier-pay-0002");
  assert.equal(second.status, "PAID");
  invoice = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: data.invoiceId } });
  assert.equal(invoice.paidAmount.toFixed(2), "1100.00");
  assert.equal(invoice.status, "PAID");
  const txs = await prisma.cashTransaction.findMany({ where: { commerceId: data.commerceId } });
  assert.equal(txs.length, 2);
  assert.equal(txs.reduce((sum, t) => sum + Number(t.amount), 0), 1100);
});

test("rejeu idempotent sans double dépense et conflit si payload différent", async () => {
  const data = await setup("Idempotence paiement");
  const first = await payment(data, "250", "supplier-pay-retry-1");
  const replay = await payment(data, "250", "supplier-pay-retry-1");
  assert.equal(replay.duplicate, true);
  assert.equal(replay.paymentId, first.paymentId);
  await assert.rejects(payment(data, "300", "supplier-pay-retry-1"),
    (error: unknown) => error instanceof SupplierPaymentError && error.code === "CONFLICT");
  assert.equal(await prisma.cashTransaction.count({ where: { commerceId: data.commerceId } }), 1);
});

test("refuse le dépassement du solde et ne crée aucun mouvement", async () => {
  const data = await setup("Dépassement facture");
  await assert.rejects(payment(data, "1100.01", "supplier-pay-over-1"), /dépasse le solde/);
  assert.equal(await prisma.supplierInvoicePayment.count({ where: { commerceId: data.commerceId } }), 0);
  assert.equal(await prisma.cashTransaction.count({ where: { commerceId: data.commerceId } }), 0);
});

test("isolation multi-commerce et adhésion désactivée", async () => {
  const first = await setup("Finance commerce A");
  const second = await setup("Finance commerce B");
  await assert.rejects(recordSupplierInvoicePayment({
    commerceId: first.commerceId, userId: first.userId, membershipId: first.membershipId,
    invoiceId: second.invoiceId, cashAccountId: first.accountId, idempotencyKey: "supplier-pay-tenant-1",
    amount: new Prisma.Decimal("10"), method: "CASH", paidAt: new Date()
  }), (error: unknown) => error instanceof SupplierPaymentError && error.code === "NOT_FOUND");
  await prisma.membership.update({ where: { id: first.membershipId }, data: { active: false } });
  await assert.rejects(payment(first, "10", "supplier-pay-disabled-1"),
    (error: unknown) => error instanceof SupplierPaymentError && error.code === "FORBIDDEN");
});
