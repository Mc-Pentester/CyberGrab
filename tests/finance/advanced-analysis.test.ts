import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { breakEven, forecastMonthlyRevenue, financialAlerts } from "../../src/finance/advanced-analysis";

const d = (value: string) => new Prisma.Decimal(value);

test("calcule le seuil de rentabilité et la marge de sécurité", () => {
  const result = breakEven({ currencyCode: "HTG", revenue: d("1000"), variableCosts: d("600"), fixedExpenses: d("200") });
  assert.equal(result.contributionMarginRate, "40.00");
  assert.equal(result.breakEvenRevenue, "500.00");
  assert.equal(result.safetyMargin, "500.00");
  assert.equal(result.status, "ABOVE");
});

test("signale un seuil de rentabilité impossible si la marge sur coûts variables est nulle", () => {
  const result = breakEven({ currencyCode: "HTG", revenue: d("100"), variableCosts: d("110"), fixedExpenses: d("20") });
  assert.equal(result.status, "UNREACHABLE");
  assert.equal(result.breakEvenRevenue, null);
});

test("prévoit le CA sur les trois derniers mois disponibles", () => {
  const result = forecastMonthlyRevenue([d("100"), d("200"), d("300"), d("600")], d("400"));
  assert.equal(result.projectedRevenue, "366.67");
  assert.equal(result.targetGap, "-33.33");
  assert.equal(result.confidence, "THREE_MONTHS");
});

test("ne fabrique pas de prévision sans historique", () => {
  assert.equal(forecastMonthlyRevenue([], d("100")).projectedRevenue, null);
});

test("détecte pertes, marges faibles et coûts incomplets", () => {
  const alerts = financialAlerts([
    { name: "Perte", currencyCode: "HTG", grossProfit: d("-2"), marginRate: d("-5"), costComplete: true },
    { name: "Faible", currencyCode: "HTG", grossProfit: d("5"), marginRate: d("10"), costComplete: true },
    { name: "Inconnu", currencyCode: "HTG", grossProfit: null, marginRate: null, costComplete: false },
  ]);
  assert.deepEqual(alerts.map(item => item.type), ["LOSS_MAKING", "LOW_MARGIN", "COST_INCOMPLETE"]);
});
