"use client";

import { useCallback, useEffect, useState } from "react";

type Account = { id: string; name: string; currencyCode: string; isActive: boolean };
type Summary = { currencyCode: string; revenue: string; expenses: string; netCashResult: string };
type Pending = { id: string; orderNumber: string; amount: string; currencyCode: string; method: string; refundCount: number };
type Report = { summary: Summary[]; pendingPayments: Pending[]; note: string };

const money = (value: string, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(Number(value));

export function FinanceReports({ canManage }: { canManage: boolean }) {
  const [report, setReport] = useState<Report>({ summary: [], pendingPayments: [], note: "" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [reportRes, accountRes] = await Promise.all([
      fetch("/api/finance/reports", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/finance/cash-accounts", { credentials: "same-origin", cache: "no-store" })
    ]);
    const [reportBody, accountBody] = await Promise.all([reportRes.json(), accountRes.json()]);
    if (!reportRes.ok) throw new Error(reportBody.error ?? "Chargement des rapports impossible.");
    if (!accountRes.ok) throw new Error(accountBody.error ?? "Chargement des comptes impossible.");
    setReport(reportBody);
    setAccounts(accountBody.accounts ?? []);
  }, []);

  useEffect(() => { void load().catch(e => setError(e instanceof Error ? e.message : "Chargement impossible.")); }, [load]);

  async function reconcile(paymentId: string) {
    const cashAccountId = selected[paymentId];
    if (!cashAccountId || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/finance/reconcile", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId, cashAccountId })
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Rapprochement impossible.");
      await load();
      setMessage(body.reconciliation?.duplicate ? "Encaissement déjà rapproché." : "Encaissement et remboursements rapprochés.");
    } catch (e) { setError(e instanceof Error ? e.message : "Rapprochement impossible."); }
    finally { setBusy(false); }
  }

  return <section className="workspace-card">
    <div className="recipe-heading"><div><p className="eyebrow">Analyse financière</p><h2>Rapports de recettes, dépenses et résultat</h2><p>Totaux des mouvements de trésorerie du mois en cours, ventilés par devise.</p></div><button className="button button--secondary" type="button" onClick={() => void load().catch(e => setError(e instanceof Error ? e.message : "Actualisation impossible."))}>Actualiser</button></div>
    <div className="finance-summary">
      {report.summary.map(item => <article className="finance-summary__item" key={item.currencyCode}>
        <small>Recettes · {item.currencyCode}</small><strong>{money(item.revenue,item.currencyCode)}</strong>
        <small>Dépenses : {money(item.expenses,item.currencyCode)}</small><small>Solde net : {money(item.netCashResult,item.currencyCode)}</small>
      </article>)}
      {!report.summary.length && <p className="workspace-card__welcome">Aucun mouvement pour cette période.</p>}
    </div>
    <p className="workspace-card__notice">{report.note}</p>
    <div className="recipe-heading"><div><p className="eyebrow">Rapprochement</p><h3>Encaissements à affecter ({report.pendingPayments.length})</h3><p>Les paiements sans compte unique correspondant à leur devise attendent une affectation.</p></div></div>
    <div className="inventory-list">
      {report.pendingPayments.map(payment => <div className="inventory-row" key={payment.id}>
        <div><strong>Commande {payment.orderNumber}</strong><small>{payment.method} · {money(payment.amount,payment.currencyCode)} · {payment.refundCount} remboursement(s)</small></div>
        {canManage && <div className="finance-payment">
          <label>Compte<select value={selected[payment.id] ?? ""} onChange={e => setSelected(current => ({ ...current, [payment.id]: e.target.value }))}>
            <option value="">Choisir</option>{accounts.filter(a => a.isActive && a.currencyCode === payment.currencyCode).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select></label>
          <button className="button" type="button" disabled={busy || !selected[payment.id]} onClick={() => void reconcile(payment.id)}>Rapprocher</button>
        </div>}
      </div>)}
      {!report.pendingPayments.length && <p className="workspace-card__welcome">Tous les encaissements sont rapprochés.</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p className="form-success" role="status">{message}</p>}
  </section>;
}
