import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { prisma } from "@/src/server/prisma";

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
      include: {
        lines: { include: { product: { include: { recipe: { include: { ingredients: true } } } } } },
      },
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

  const currencies = new Set<string>([...expenses.map(item => item.currencyCode), ...periodRefunds.map(item => item.payment.currencyCode)]);
  const revenue = new Map<string, Prisma.Decimal>();
  const cogs = new Map<string, Prisma.Decimal>();
  const refunds = new Map<string, Prisma.Decimal>();
  const refundsByOrder = new Map<string, Prisma.Decimal>();
  for (const refund of periodRefunds) {
    const currency = refund.payment.currencyCode;
    refunds.set(currency, (refunds.get(currency) ?? zero()).plus(refund.amount));
    refundsByOrder.set(refund.payment.orderId, (refundsByOrder.get(refund.payment.orderId) ?? zero()).plus(refund.amount));
  }
  const productTotals = new Map<string, { name: string; currencyCode: string; quantity: Prisma.Decimal; sales: Prisma.Decimal; cost: Prisma.Decimal; missingCost: boolean }>();
  const orderMargins: Array<{ orderNumber: string; currencyCode: string; revenue: string; costOfGoods: string; grossProfit: string; marginRate: string }> = [];
  let uncostedLines = 0;

  for (const order of orders) {
    const currency = order.currencyCode;
    currencies.add(currency);
    let orderRevenue = zero();
    let orderCost = zero();
    for (const line of order.lines) {
      const sales = line.lineTotal;
      orderRevenue = orderRevenue.plus(sales);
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
      if (missingCost) uncostedLines++;
      orderCost = orderCost.plus(lineCost);
      const key = (line.productId ?? line.productName) + ":" + currency;
      const item = productTotals.get(key) ?? { name: line.productName, currencyCode: currency, quantity: zero(), sales: zero(), cost: zero(), missingCost: false };
      item.quantity = item.quantity.plus(line.quantity);
      item.sales = item.sales.plus(sales);
      item.cost = item.cost.plus(lineCost);
      item.missingCost ||= missingCost;
      productTotals.set(key, item);
    }
    const refunded = refundsByOrder.get(order.id) ?? zero();
    revenue.set(currency, (revenue.get(currency) ?? zero()).plus(orderRevenue));
    cogs.set(currency, (cogs.get(currency) ?? zero()).plus(orderCost));
    orderMargins.push({ orderNumber: order.orderNumber, currencyCode: currency, revenue: money(orderRevenue.minus(refunded)),
      costOfGoods: money(orderCost), grossProfit: money(orderRevenue.minus(refunded).minus(orderCost)),
      marginRate: orderRevenue.isZero() ? "0.00" : money(orderRevenue.minus(refunded).minus(orderCost).div(orderRevenue).mul(100)) });
  }

  const summary = [...currencies].sort().map(currencyCode => {
    const sales = revenue.get(currencyCode) ?? zero();
    const refund = refunds.get(currencyCode) ?? zero();
    const netRevenue = sales.minus(refund);
    const cost = cogs.get(currencyCode) ?? zero();
    const grossProfit = netRevenue.minus(cost);
    const operatingExpenses = expenses.filter(item => item.currencyCode === currencyCode).reduce((sum, item) => sum.plus(item.amount), zero());
    return { currencyCode, grossRevenue: money(sales), refunds: money(refund), netRevenue: money(netRevenue),
      costOfGoodsSold: money(cost), grossProfit: money(grossProfit),
      grossMarginRate: netRevenue.isZero() ? "0.00" : money(grossProfit.div(netRevenue).mul(100)),
      operatingExpenses: money(operatingExpenses), netProfit: money(grossProfit.minus(operatingExpenses)) };
  });
  const products = [...productTotals.values()].map(item => ({ name: item.name, currencyCode: item.currencyCode,
    quantity: item.quantity.toFixed(3), revenue: money(item.sales), costOfGoodsSold: money(item.cost),
    grossProfit: money(item.sales.minus(item.cost)), marginRate: item.sales.isZero() ? "0.00" : money(item.sales.minus(item.cost).div(item.sales).mul(100)),
    costComplete: !item.missingCost })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return NextResponse.json({
    period: { start: startAt.toISOString(), end: endAt.toISOString() }, summary, products, orders: orderMargins,
    costing: { method: "Coût moyen pondéré des réceptions d’approvisionnement connues, par article et devise.",
      uncostedLines, complete: uncostedLines === 0,
      limitations: ["Les coûts utilisent les recettes actuellement actives : les anciennes versions de recette ne sont pas historisées.",
        "Les produits sans réception valorisée dans la devise de vente sont signalés comme coût incomplet.",
        "Les charges d’exploitation correspondent aux sorties de trésorerie non liées aux règlements fournisseurs; les achats de stock sont comptabilisés en coût des ventes lors de la vente."] },
  }, { headers });
}
