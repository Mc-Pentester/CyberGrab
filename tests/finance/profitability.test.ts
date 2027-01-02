import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { allocateRefunds, profitability } from "../../src/finance/profitability";

test("répartit les remboursements au prorata des lignes sans perte d'arrondi", () => {
  const allocations = allocateRefunds([new Prisma.Decimal("60"), new Prisma.Decimal("40")], new Prisma.Decimal("25"));
  assert.equal(allocations[0].plus(allocations[1]).toFixed(2), "25.00");
  assert.equal(allocations[0].toDecimalPlaces(2).toFixed(2), "15.00");
  assert.equal(allocations[1].toDecimalPlaces(2).toFixed(2), "10.00");
});
test("retourne zéro pour une commande sans ligne ou sans montant positif", () => {
  assert.deepEqual(allocateRefunds([], new Prisma.Decimal("10")), []);
  assert.equal(allocateRefunds([new Prisma.Decimal("0")], new Prisma.Decimal("10"))[0].toFixed(2), "0.00");
});
test("ne publie aucun bénéfice lorsque le coût est incomplet", () => {
  assert.deepEqual(profitability(new Prisma.Decimal("100"), new Prisma.Decimal("20"), false),
    { costOfGoodsSold: null, grossProfit: null, marginRate: null });
});
test("calcule le taux de marge sur le chiffre d'affaires net", () => {
  assert.deepEqual(profitability(new Prisma.Decimal("75"), new Prisma.Decimal("25"), true),
    { costOfGoodsSold: "25.00", grossProfit: "50.00", marginRate: "66.67" });
});
