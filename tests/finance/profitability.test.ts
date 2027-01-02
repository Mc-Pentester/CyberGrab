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


test("exclut les réceptions postérieures à la vente du coût moyen pondéré", async () => {
  const { weightedAverageUnitCosts } = await import("../../src/finance/profitability");
  const receipts = [
    { productId: "p1", currencyCode: "HTG", quantity: new Prisma.Decimal("10"), unitCost: new Prisma.Decimal("5"), receivedAt: new Date("2026-01-01T10:00:00Z") },
    { productId: "p1", currencyCode: "HTG", quantity: new Prisma.Decimal("10"), unitCost: new Prisma.Decimal("15"), receivedAt: new Date("2026-01-03T10:00:00Z") },
  ];
  const beforeSecondReceipt = weightedAverageUnitCosts(receipts, new Date("2026-01-02T12:00:00Z"));
  const afterSecondReceipt = weightedAverageUnitCosts(receipts, new Date("2026-01-04T12:00:00Z"));
  assert.equal(beforeSecondReceipt.get("p1:HTG")?.toFixed(2), "5.00");
  assert.equal(afterSecondReceipt.get("p1:HTG")?.toFixed(2), "10.00");
});

test("répartit un remboursement entre lignes et frais de livraison", () => {
  const shares = allocateRefunds([new Prisma.Decimal("80"), new Prisma.Decimal("20")], new Prisma.Decimal("25"));
  assert.equal(shares[0].plus(shares[1]).toFixed(2), "25.00");
  assert.equal(shares[0].toFixed(2), "20.00");
  assert.equal(shares[1].toFixed(2), "5.00");
});
