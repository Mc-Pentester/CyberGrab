"use client";

import { useEffect, useState } from "react";

type Summary = { currencyCode: string; grossRevenue: string; refunds: string; netRevenue: string; costOfGoodsSold: string; grossProfit: string; grossMarginRate: string; operatingExpenses: string; netProfit: string };
type Product = { name: string; currencyCode: string; quantity: string; revenue: string; costOfGoodsSold: string; grossProfit: string; marginRate: string; costComplete: boolean };
type Order = { orderNumber: string; currencyCode: string; revenue: string; costOfGoods: string; grossProfit: string; marginRate: string };
type Report = { summary: Summary[]; products: Product[]; orders: Order[]; costing: { method: string; uncostedLines: number; complete: boolean; limitations: string[] } };
const money = (value: string, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(Number(value));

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
          <small>Coût des ventes : {money(row.costOfGoodsSold,row.currencyCode)}</small>
          <small>Bénéfice brut : {money(row.grossProfit,row.currencyCode)} ({row.grossMarginRate} %)</small>
          <small>Charges d’exploitation : {money(row.operatingExpenses,row.currencyCode)}</small>
          <strong>Bénéfice net : {money(row.netProfit,row.currencyCode)}</strong>
        </article>)}
        {!report.summary.length && <p>Aucune vente terminée sur la période.</p>}
      </div>
      <h3>Marges par produit</h3>
      <div className="inventory-list">{report.products.map((item,index) => <article className="inventory-row" key={item.name+item.currencyCode+index}>
        <div><strong>{item.name}</strong><small>{item.quantity} vendu(s) · CA {money(item.revenue,item.currencyCode)} · Coût {money(item.costOfGoodsSold,item.currencyCode)}</small></div>
        <div><strong>{money(item.grossProfit,item.currencyCode)}</strong><small>Marge {item.marginRate} % {item.costComplete ? "" : "· coût incomplet"}</small></div>
      </article>)}</div>
      <h3>Marges par commande</h3>
      <div className="inventory-list">{report.orders.map(item => <article className="inventory-row" key={item.orderNumber}>
        <div><strong>Commande {item.orderNumber}</strong><small>CA net {money(item.revenue,item.currencyCode)} · Coût {money(item.costOfGoods,item.currencyCode)}</small></div>
        <div><strong>{money(item.grossProfit,item.currencyCode)}</strong><small>Marge {item.marginRate} %</small></div>
      </article>)}</div>
      <p className="workspace-card__notice">{report.costing.method} {report.costing.uncostedLines} ligne(s) sans coût complet.</p>
      <ul>{report.costing.limitations.map(note => <li key={note}>{note}</li>)}</ul>
    </>}
  </section>;
}
