import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";
import { allocateRefunds, profitability } from "@/src/finance/profitability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };
const zero = () => new Prisma.Decimal(0);
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);

export async function GET(request: Request) {
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "Authentification requise." }, { status: 401, headers });
  if (!hasPermission(session.membership.role, "finance.read")) return NextResponse.json({ error: "Permission insuffisante." }, { status: 403, headers });

  const params = new URL(request.url).searchParams;
  const now = new Date();
  const startAt = params.has("start") ? new Date(params.get("start")!) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const endAt = params.has("end") ? new Date(params.get("end")!) : now;
  if (!Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || startAt > endAt) {
    return NextResponse.json({ error: "Période de rapport invalide." }, { status: 400, headers });
  }
  const commerceId = session.commerce.id;
  const [orders, receipts, periodRefunds, expenses] = await Promise.all([
    prisma.order.findMany({
      where: { commerceId, status: "COMPLETED", createdAt: { gte: startAt, lte: endAt } },
      include: { lines: { include: { product: { include: { recipe: { include: { ingredients: true } } } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.purchaseOrderReceiptLine.findMany({
      where: { commerceId, createdAt: { lte: endAt } },
      include: { purchaseOrderLine: { include: { purchaseOrder: { select: { currencyCode: true } } } } },
    }),
    prisma.paymentRefund.findMany({
      where: { commerceId, createdAt: { gte: startAt, lte: endAt } },
      include: { payment: { select: { orderId: true, currencyCode: true } } },
    }),
    prisma.cashTransaction.findMany({
      where: { commerceId, type: "EXPENSE", supplierPaymentId: null, refundId: null, occurredAt: { gte: startAt, lte: endAt } },
      select: { amount: true, currencyCode: true },
    }),
  ]);

  // Coût moyen pondéré des réceptions connues, par article et devise.
  const costBuckets = new Map<string, { quantity: Prisma.Decimal; value: Prisma.Decimal }>();
  for (const receipt of receipts) {
    const currency = receipt.purchaseOrderLine.purchaseOrder.currencyCode;
    const key = receipt.productId + ":" + currency;
    const bucket = costBuckets.get(key) ?? { quantity: zero(), value: zero() };
    bucket.quantity = bucket.quantity.plus(receipt.quantity);
    bucket.value = bucket.value.plus(receipt.quantity.mul(receipt.unitCost));
    costBuckets.set(key, bucket);
  }
  const unitCosts = new Map<string, Prisma.Decimal>();
  for (const [key, bucket] of costBuckets) {
    if (bucket.quantity.gt(0)) unitCosts.set(key, bucket.value.div(bucket.quantity));
  }

  const currencies = new Set<string>([
    ...expenses.map(item => item.currencyCode),
    ...periodRefunds.map(item => item.payment.currencyCode),
    ...orders.map(order => order.currencyCode),
  ]);
  const revenue = new Map<string, Prisma.Decimal>();
  const cogs = new Map<string, Prisma.Decimal>();
  const refunds = new Map<string, Prisma.Decimal>();
  const refundsByOrder = new Map<string, Prisma.Decimal>();
  for (const refund of periodRefunds) {
    const currency = refund.payment.currencyCode;
    refunds.set(currency, (refunds.get(currency) ?? zero()).plus(refund.amount));
    refundsByOrder.set(refund.payment.orderId, (refundsByOrder.get(refund.payment.orderId) ?? zero()).plus(refund.amount));
  }

  type ProductTotal = { name: string; currencyCode: string; quantity: Prisma.Decimal; sales: Prisma.Decimal; cost: Prisma.Decimal; missingCost: boolean };
  const productTotals = new Map<string, ProductTotal>();
  const orderMargins: Array<{ orderNumber: string; currencyCode: string; revenue: string; costOfGoods: string | null; grossProfit: string | null; marginRate: string | null; costComplete: boolean }> = [];
  const uncostedByCurrency = new Map<string, number>();
  let uncostedLines = 0;

  for (const order of orders) {
    const currency = order.currencyCode;
    let orderRevenue = zero();
    let orderCost = zero();
    let orderMissingCost = false;
    const refunded = refundsByOrder.get(order.id) ?? zero();
    const refundShares = allocateRefunds(order.lines.map(line => line.lineTotal), refunded);

    for (const [index, line] of order.lines.entries()) {
      // Le remboursement est réparti sur les produits au prorata de leur part du total de la commande.
      const netSales = line.lineTotal.minus(refundShares[index] ?? zero());
      orderRevenue = orderRevenue.plus(line.lineTotal);
      let lineCost = zero();
      let missingCost = false;
      const soldProduct = line.product;
      if (soldProduct?.kind === "SERVICE") {
        lineCost = zero();
      } else if (soldProduct?.recipe?.isActive) {
        for (const ingredient of soldProduct.recipe.ingredients) {
          const unitCost = unitCosts.get(ingredient.ingredientProductId + ":" + currency);
          if (!unitCost) { missingCost = true; continue; }
          lineCost = lineCost.plus(ingredient.quantity.mul(line.quantity).mul(unitCost));
        }
      } else if (soldProduct) {
        const unitCost = unitCosts.get(soldProduct.id + ":" + currency);
        if (unitCost) lineCost = unitCost.mul(line.quantity);
        else missingCost = true;
      } else {
        missingCost = true;
      }
      if (missingCost) {
        uncostedLines++;
        uncostedByCurrency.set(currency, (uncostedByCurrency.get(currency) ?? 0) + 1);
        orderMissingCost = true;
      }
      orderCost = orderCost.plus(lineCost);
      const key = (line.productId ?? line.productName) + ":" + currency;
      const item = productTotals.get(key) ?? { name: line.productName, currencyCode: currency, quantity: zero(), sales: zero(), cost: zero(), missingCost: false };
      item.quantity = item.quantity.plus(line.quantity);
      item.sales = item.sales.plus(netSales);
      item.cost = item.cost.plus(lineCost);
      item.missingCost ||= missingCost;
      productTotals.set(key, item);
    }

    revenue.set(currency, (revenue.get(currency) ?? zero()).plus(orderRevenue));
    cogs.set(currency, (cogs.get(currency) ?? zero()).plus(orderCost));
    const netOrderRevenue = orderRevenue.minus(refunded);
    const result = profitability(netOrderRevenue, orderCost, !orderMissingCost);
    orderMargins.push({
      orderNumber: order.orderNumber,
      currencyCode: currency,
      revenue: money(netOrderRevenue),
      costOfGoods: result.costOfGoodsSold,
      grossProfit: result.grossProfit,
      marginRate: result.marginRate,
      costComplete: !orderMissingCost,
    });
  }

  const summary = [...currencies].sort().map(currencyCode => {
    const sales = revenue.get(currencyCode) ?? zero();
    const refund = refunds.get(currencyCode) ?? zero();
    const netRevenue = sales.minus(refund);
    const cost = cogs.get(currencyCode) ?? zero();
    const complete = (uncostedByCurrency.get(currencyCode) ?? 0) === 0;
    const result = profitability(netRevenue, cost, complete);
    const operatingExpenses = expenses.filter(item => item.currencyCode === currencyCode).reduce((sum, item) => sum.plus(item.amount), zero());
    return {
      currencyCode,
      grossRevenue: money(sales),
      refunds: money(refund),
      netRevenue: money(netRevenue),
      costOfGoodsSold: result.costOfGoodsSold,
      grossProfit: result.grossProfit,
      grossMarginRate: result.marginRate,
      operatingExpenses: money(operatingExpenses),
      netProfit: result.grossProfit === null ? null : money(new Prisma.Decimal(result.grossProfit).minus(operatingExpenses)),
      costComplete: complete,
      uncostedLines: uncostedByCurrency.get(currencyCode) ?? 0,
    };
  });
  const products = [...productTotals.values()].map(item => {
    const result = profitability(item.sales, item.cost, !item.missingCost);
    return {
      name: item.name,
      currencyCode: item.currencyCode,
      quantity: item.quantity.toFixed(3),
      revenue: money(item.sales),
      costOfGoodsSold: result.costOfGoodsSold,
      grossProfit: result.grossProfit,
      marginRate: result.marginRate,
      costComplete: !item.missingCost,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "fr"));

  return NextResponse.json({
    period: { start: startAt.toISOString(), end: endAt.toISOString() },
    summary,
    products,
    orders: orderMargins,
    costing: {
      method: "Coût moyen pondéré des réceptions d’approvisionnement connues, par article et devise.",
      uncostedLines,
      complete: uncostedLines === 0,
      limitations: [
        "Les remboursements sont répartis entre les produits au prorata de leur montant dans la commande; les remboursements partiels par ligne ne sont pas enregistrés séparément.",
        "Les coûts utilisent les recettes actuellement actives : les anciennes versions de recette ne sont pas historisées.",
        "Tout coût manquant rend le bénéfice et la marge concernés indéterminés plutôt que de les assimiler à zéro.",
        "Les charges d’exploitation correspondent aux sorties de trésorerie non liées aux règlements fournisseurs; les achats de stock sont comptabilisés en coût des ventes lors de la vente.",
      ],
    },
  }, { headers });
}
