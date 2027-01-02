import { Prisma } from "@prisma/client";

const zero = () => new Prisma.Decimal(0);

/** Répartit un remboursement au prorata du montant des lignes, sans perdre de centime. */
export function allocateRefunds(lineTotals: Prisma.Decimal[], refund: Prisma.Decimal): Prisma.Decimal[] {
  const total = lineTotals.reduce((sum, value) => sum.plus(value), zero());
  if (lineTotals.length === 0 || total.lte(0) || refund.isZero()) return lineTotals.map(() => zero());
  let allocated = zero();
  return lineTotals.map((value, index) => {
    if (index === lineTotals.length - 1) return refund.minus(allocated);
    const share = refund.mul(value).div(total);
    allocated = allocated.plus(share);
    return share;
  });
}

export function profitability(netRevenue: Prisma.Decimal, cost: Prisma.Decimal, complete: boolean) {
  if (!complete) return { costOfGoodsSold: null, grossProfit: null, marginRate: null };
  const grossProfit = netRevenue.minus(cost);
  return {
    costOfGoodsSold: cost.toDecimalPlaces(2).toFixed(2),
    grossProfit: grossProfit.toDecimalPlaces(2).toFixed(2),
    marginRate: netRevenue.isZero() ? "0.00" : grossProfit.div(netRevenue).mul(100).toDecimalPlaces(2).toFixed(2),
  };
}


export type CostReceipt = {
  productId: string;
  currencyCode: string;
  quantity: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  receivedAt: Date;
};

/** Calcule le coût moyen pondéré uniquement avec les réceptions déjà effectuées à la date de vente. */
export function weightedAverageUnitCosts(receipts: CostReceipt[], saleAt: Date): Map<string, Prisma.Decimal> {
  const buckets = new Map<string, { quantity: Prisma.Decimal; value: Prisma.Decimal }>();
  for (const receipt of receipts) {
    if (receipt.receivedAt > saleAt) continue;
    const key = receipt.productId + ":" + receipt.currencyCode;
    const bucket = buckets.get(key) ?? { quantity: zero(), value: zero() };
    bucket.quantity = bucket.quantity.plus(receipt.quantity);
    bucket.value = bucket.value.plus(receipt.quantity.mul(receipt.unitCost));
    buckets.set(key, bucket);
  }
  const costs = new Map<string, Prisma.Decimal>();
  for (const [key, bucket] of buckets) {
    if (bucket.quantity.gt(0)) costs.set(key, bucket.value.div(bucket.quantity));
  }
  return costs;
}
