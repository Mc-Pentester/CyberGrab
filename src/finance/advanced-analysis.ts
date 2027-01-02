import { Prisma } from "@prisma/client";

const zero = () => new Prisma.Decimal(0);
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);
const rate = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);

export type FinancialPeriod = {
  currencyCode: string;
  revenue: Prisma.Decimal;
  variableCosts: Prisma.Decimal;
  fixedExpenses: Prisma.Decimal;
};

export function breakEven(period: FinancialPeriod) {
  const contribution = period.revenue.minus(period.variableCosts);
  if (period.revenue.lte(0) || contribution.lte(0)) {
    return { contributionMarginRate: null, breakEvenRevenue: null, safetyMargin: null, status: "UNREACHABLE" as const };
  }
  const contributionRate = contribution.div(period.revenue);
  const threshold = period.fixedExpenses.div(contributionRate);
  const safety = period.revenue.minus(threshold);
  return {
    contributionMarginRate: rate(contributionRate.mul(100)),
    breakEvenRevenue: money(threshold),
    safetyMargin: money(safety),
    status: safety.gte(0) ? "ABOVE" as const : "BELOW" as const,
  };
}

export function forecastMonthlyRevenue(completedMonths: Prisma.Decimal[], targetRevenue: Prisma.Decimal) {
  const usable = completedMonths.slice(-3);
  if (usable.length === 0) return { projectedRevenue: null, targetRevenue: money(targetRevenue), targetGap: null, confidence: "INSUFFICIENT_DATA" as const };
  const average = usable.reduce((sum, value) => sum.plus(value), zero()).div(usable.length);
  return {
    projectedRevenue: money(average),
    targetRevenue: money(targetRevenue),
    targetGap: money(average.minus(targetRevenue)),
    confidence: usable.length >= 3 ? "THREE_MONTHS" as const : "LIMITED_HISTORY" as const,
  };
}

export function financialAlerts(products: Array<{ name: string; currencyCode: string; grossProfit: Prisma.Decimal | null; marginRate: Prisma.Decimal | null; costComplete: boolean }>, minimumMarginPercent = new Prisma.Decimal(20)) {
  return products.flatMap(product => {
    if (!product.costComplete || product.grossProfit === null || product.marginRate === null) {
      return [{ type: "COST_INCOMPLETE" as const, severity: "WARNING" as const, ...product, message: "Coût incomplet : rentabilité non déterminable." }];
    }
    if (product.grossProfit.lt(0)) {
      return [{ type: "LOSS_MAKING" as const, severity: "CRITICAL" as const, ...product, message: "Produit vendu à perte." }];
    }
    if (product.marginRate.lt(minimumMarginPercent)) {
      return [{ type: "LOW_MARGIN" as const, severity: "WARNING" as const, ...product, message: `Marge inférieure au seuil de ${minimumMarginPercent.toFixed(2)} %.` }];
    }
    return [];
  });
}
