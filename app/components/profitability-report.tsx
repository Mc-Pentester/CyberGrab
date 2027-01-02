"use client";

import { useEffect, useState } from "react";

type Summary = { currencyCode: string; grossRevenue: string; refunds: string; netRevenue: string; costOfGoodsSold: string | null; grossProfit: string | null; grossMarginRate: string | null; operatingExpenses: string; netProfit: string | null; costComplete: boolean; uncostedLines: number };
type Product = { name: string; currencyCode: string; quantity: string; revenue: string; costOfGoodsSold: string | null; grossProfit: string | null; marginRate: string | null; costComplete: boolean };
type Order = { orderNumber: string; currencyCode: string; revenue: string; costOfGoods: string | null; grossProfit: string | null; marginRate: string | null; costComplete: boolean };
type Report = { summary: Summary[]; products: Product[]; orders: Order[]; costing: { method: string; uncostedLines: number; complete: boolean; limitations: string[] } };
const money = (value: string, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(Number(value));
const knownMoney = (value: string | null, currency: string) => value === null ? "Indéterminé" : money(value, currency);
const knownRate = (value: string | null) => value === null ? "Indéterminée" : value + " %";

export function ProfitabilityReport() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    fetch("/api/finance/profitability", { credentials: "same-origin", cache: "no-store" })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Rapport indisponible."); return body as Report; })
      .then(body => { if (active) setReport(body); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Rapport indisponible."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <section className="workspace-card">
    <p className="eyebrow">Rentabilité réelle</p><h2>Compte de résultat et marges</h2>
    <p>Calcul fondé sur les commandes terminées et les coûts d’approvisionnement connus.</p>
    {loading && <p>Calcul des marges…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {report && <>
      <div className="finance-summary">
        {report.summary.map(row => <article className="finance-summary__item" key={row.currencyCode}>
          <small>Chiffre d’affaires brut · {row.currencyCode}</small><strong>{money(row.grossRevenue,row.currencyCode)}</strong>
          <small>Remboursements : {money(row.refunds,row.currencyCode)}</small>
          <small>Chiffre d’affaires net : {money(row.netRevenue,row.currencyCode)}</small>
          <small>Coût des ventes : {knownMoney(row.costOfGoodsSold,row.currencyCode)}</small>
          <small>Bénéfice brut : {knownMoney(row.grossProfit,row.currencyCode)} ({knownRate(row.grossMarginRate)})</small>
          <small>Charges d’exploitation : {money(row.operatingExpenses,row.currencyCode)}</small>
          <strong>Bénéfice net : {knownMoney(row.netProfit,row.currencyCode)}</strong>
          {!row.costComplete && <small role="status">Coût incomplet : {row.uncostedLines} ligne(s) non valorisée(s).</small>}
        </article>)}
        {!report.summary.length && <p>Aucune vente terminée sur la période.</p>}
      </div>
      <h3>Marges par produit</h3>
      <div className="inventory-list">{report.products.map((item,index) => <article className="inventory-row" key={item.name+item.currencyCode+index}>
        <div><strong>{item.name}</strong><small>{item.quantity} vendu(s) · CA net {money(item.revenue,item.currencyCode)} · Coût {knownMoney(item.costOfGoodsSold,item.currencyCode)}</small></div>
        <div><strong>{knownMoney(item.grossProfit,item.currencyCode)}</strong><small>Marge {knownRate(item.marginRate)} {item.costComplete ? "" : "· coût incomplet"}</small></div>
      </article>)}</div>
      <h3>Marges par commande</h3>
      <div className="inventory-list">{report.orders.map(item => <article className="inventory-row" key={item.orderNumber}>
        <div><strong>Commande {item.orderNumber}</strong><small>CA net {money(item.revenue,item.currencyCode)} · Coût {knownMoney(item.costOfGoods,item.currencyCode)}</small></div>
        <div><strong>{knownMoney(item.grossProfit,item.currencyCode)}</strong><small>Marge {knownRate(item.marginRate)} {item.costComplete ? "" : "· coût incomplet"}</small></div>
      </article>)}</div>
      <p className="workspace-card__notice">{report.costing.method} {report.costing.uncostedLines} ligne(s) sans coût complet.</p>
      <ul>{report.costing.limitations.map(note => <li key={note}>{note}</li>)}</ul>
    </>}
  </section>;
}
