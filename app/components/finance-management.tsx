"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

type Supplier = { id: string; name: string };
type Order = { id: string; orderNumber: string; supplier: { id: string; name: string }; currencyCode: string; status: string };
type Account = { id: string; name: string; currencyCode: string; openingBalance: string; balance: string; isActive: boolean };
type Payment = { id: string; amount: string; method: string; reference: string | null; paidAt: string; cashAccount: { name: string } };
type Invoice = { id: string; invoiceNumber: string; currencyCode: string; subtotal: string; taxAmount: string; totalAmount: string; paidAmount: string; status: string; issuedAt: string; dueAt: string | null; supplier: Supplier; purchaseOrder: { id: string; orderNumber: string } | null; payments: Payment[] };
type PendingPayment = { idempotencyKey: string; amount: string; cashAccountId: string; method: string; reference: string; paidAt: string };

const money = (value: string, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(Number(value));

export function FinanceManagement({ canManage }: { canManage: boolean }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [transactions, setTransactions] = useState<Array<{ id: string; type: string; amount: string; currencyCode: string; description: string; occurredAt: string; cashAccount: { name: string } }>>([]);
  const [accountDraft, setAccountDraft] = useState({ name: "", currencyCode: "HTG", openingBalance: "0" });
  const [invoiceDraft, setInvoiceDraft] = useState({ supplierId: "", purchaseOrderId: "", invoiceNumber: "", currencyCode: "HTG", subtotal: "", taxAmount: "0", issuedAt: new Date().toISOString().slice(0,10), dueAt: "", notes: "" });
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, { amount: string; cashAccountId: string; method: string; reference: string }>>({});
  const [pendingPayments, setPendingPayments] = useState<Record<string, PendingPayment>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [invoiceRes, cashRes, supplierRes, orderRes] = await Promise.all([
      fetch("/api/finance/supplier-invoices", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/finance/cash-accounts", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/inventory/suppliers", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/inventory/purchase-orders", { credentials: "same-origin", cache: "no-store" })
    ]);
    const [invoiceBody, cashBody, supplierBody, orderBody] = await Promise.all([invoiceRes.json(), cashRes.json(), supplierRes.json(), orderRes.json()]);
    for (const [res, body] of [[invoiceRes,invoiceBody],[cashRes,cashBody],[supplierRes,supplierBody],[orderRes,orderBody]] as const) if (!res.ok) throw new Error(body.error ?? "Chargement financier impossible.");
    setInvoices(invoiceBody.invoices ?? []);
    setAccounts(cashBody.accounts ?? []);
    setTransactions(cashBody.transactions ?? []);
    setSuppliers(supplierBody.suppliers ?? []);
    setOrders(orderBody.orders ?? []);
    setInvoiceDraft(current => ({ ...current, supplierId: current.supplierId || supplierBody.suppliers?.[0]?.id || "" }));
  }, []);

  useEffect(() => { void load().catch(e => setError(e instanceof Error ? e.message : "Chargement impossible.")); }, [load]);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canManage || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch("/api/finance/cash-accounts", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(accountDraft) });
      const body = await res.json(); if (!res.ok) throw new Error(body.error ?? "Création du compte impossible.");
      setAccountDraft({ name: "", currencyCode: "HTG", openingBalance: "0" }); await load(); setMessage("Compte de trésorerie créé.");
    } catch (e) { setError(e instanceof Error ? e.message : "Création impossible."); } finally { setBusy(false); }
  }

  async function createInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canManage || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch("/api/finance/supplier-invoices", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...invoiceDraft, purchaseOrderId: invoiceDraft.purchaseOrderId || null, dueAt: invoiceDraft.dueAt || null }) });
      const body = await res.json(); if (!res.ok) throw new Error(body.error ?? "Création de la facture impossible.");
      setInvoiceDraft(current => ({ ...current, invoiceNumber: "", subtotal: "", taxAmount: "0", dueAt: "", notes: "", purchaseOrderId: "" }));
      await load(); setMessage("Facture fournisseur enregistrée.");
    } catch (e) { setError(e instanceof Error ? e.message : "Création impossible."); } finally { setBusy(false); }
  }

  async function pay(invoice: Invoice) {
    if (!canManage || busy) return;
    const draft = paymentDrafts[invoice.id];
    const pending = pendingPayments[invoice.id] ?? (draft ? { ...draft, idempotencyKey: crypto.randomUUID(), paidAt: new Date().toISOString() } : null);
    if (!pending || !pending.amount || !pending.cashAccountId) { setError("Indiquez le montant et le compte de trésorerie du paiement."); return; }
    if (!pendingPayments[invoice.id]) setPendingPayments(current => ({ ...current, [invoice.id]: pending }));
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch(`/api/finance/supplier-invoices/${encodeURIComponent(invoice.id)}/payments`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending) });
      const body = await res.json(); if (!res.ok) throw new Error(body.error ?? "Paiement impossible.");
      setPendingPayments(current => { const next = { ...current }; delete next[invoice.id]; return next; });
      setPaymentDrafts(current => ({ ...current, [invoice.id]: { ...current[invoice.id], amount: "", reference: "" } }));
      await load(); setMessage(body.payment?.duplicate ? "Paiement déjà enregistré : aucune double sortie de trésorerie." : "Paiement enregistré et sortie de trésorerie comptabilisée.");
    } catch (e) { setError(e instanceof Error ? e.message : "Paiement impossible. Réessayez sans modifier les données."); } finally { setBusy(false); }
  }

  const unpaid = invoices.filter(i => i.status !== "PAID" && i.status !== "VOIDED");
  const overdue = unpaid.filter(i => i.dueAt && new Date(i.dueAt).getTime() < Date.now());
  const totals = accounts.map(a => ({ currency: a.currencyCode, balance: Number(a.balance) })).reduce<Record<string,number>>((acc, item) => { acc[item.currency] = (acc[item.currency] ?? 0) + item.balance; return acc; }, {});

  return <section className="finance-management">
    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Vue financière</p><h2>Situation de trésorerie</h2><p>Soldes par compte et par devise, sans conversion automatique entre HTG et USD.</p></div></div>
      <div className="finance-summary">
        {Object.entries(totals).map(([currency, amount]) => <article className="finance-summary__item" key={currency}><small>Trésorerie disponible · {currency}</small><strong>{money(String(amount), currency)}</strong></article>)}
        <article className="finance-summary__item"><small>Factures ouvertes</small><strong>{unpaid.length}</strong></article>
        <article className="finance-summary__item"><small>Factures en retard</small><strong>{overdue.length}</strong></article>
      </div>
    </section>

    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Trésorerie</p><h2>Comptes de caisse et banque</h2><p>Les paiements fournisseurs créent automatiquement une dépense sur le compte sélectionné.</p></div></div>
      {canManage && <form className="inventory-form" onSubmit={createAccount}>
        <h3>Ajouter un compte</h3>
        <label>Nom<input required maxLength={120} value={accountDraft.name} onChange={e => setAccountDraft({ ...accountDraft, name: e.target.value })} placeholder="Caisse principale, Banque..." /></label>
        <label>Devise<select value={accountDraft.currencyCode} onChange={e => setAccountDraft({ ...accountDraft, currencyCode: e.target.value })}><option value="HTG">HTG</option><option value="USD">USD</option></select></label>
        <label>Solde initial<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={accountDraft.openingBalance} onChange={e => setAccountDraft({ ...accountDraft, openingBalance: e.target.value })} /></label>
        <button className="button" disabled={busy || !accountDraft.name.trim()}>Créer le compte</button>
      </form>}
      <div className="inventory-list">{accounts.map(a => <div className="inventory-row" key={a.id}><div><strong>{a.name}</strong><small>{a.currencyCode} · solde initial {money(a.openingBalance,a.currencyCode)}</small></div><strong>{money(a.balance,a.currencyCode)}</strong></div>)}{!accounts.length && <p className="workspace-card__welcome">Aucun compte de trésorerie. Créez-en un pour enregistrer les règlements fournisseurs.</p>}</div>
    </section>

    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Comptes fournisseurs</p><h2>Enregistrer une facture</h2><p>Associez la facture à un fournisseur et, si nécessaire, à un bon de commande déjà créé.</p></div></div>
      {canManage && <form className="inventory-form" onSubmit={createInvoice}>
        <label>Fournisseur<select required value={invoiceDraft.supplierId} onChange={e => setInvoiceDraft({ ...invoiceDraft, supplierId: e.target.value, purchaseOrderId: "" })}><option value="">Choisir</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Bon de commande (facultatif)<select value={invoiceDraft.purchaseOrderId} onChange={e => { const order = orders.find(o => o.id === e.target.value); setInvoiceDraft({ ...invoiceDraft, purchaseOrderId: e.target.value, currencyCode: order?.currencyCode ?? invoiceDraft.currencyCode }); }}><option value="">Aucun lien</option>{orders.filter(o => o.supplier.id === invoiceDraft.supplierId && o.status !== "DRAFT" && o.status !== "CANCELLED").map(o => <option key={o.id} value={o.id}>{o.orderNumber} · {o.currencyCode}</option>)}</select></label>
        <label>Numéro de facture<input required maxLength={80} value={invoiceDraft.invoiceNumber} onChange={e => setInvoiceDraft({ ...invoiceDraft, invoiceNumber: e.target.value })} /></label>
        <label>Devise<select value={invoiceDraft.currencyCode} onChange={e => setInvoiceDraft({ ...invoiceDraft, currencyCode: e.target.value })}><option value="HTG">HTG</option><option value="USD">USD</option></select></label>
        <label>Sous-total<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={invoiceDraft.subtotal} onChange={e => setInvoiceDraft({ ...invoiceDraft, subtotal: e.target.value })} /></label>
        <label>Taxes<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={invoiceDraft.taxAmount} onChange={e => setInvoiceDraft({ ...invoiceDraft, taxAmount: e.target.value })} /></label>
        <label>Date d’émission<input type="date" required value={invoiceDraft.issuedAt} onChange={e => setInvoiceDraft({ ...invoiceDraft, issuedAt: e.target.value })} /></label>
        <label>Échéance<input type="date" value={invoiceDraft.dueAt} onChange={e => setInvoiceDraft({ ...invoiceDraft, dueAt: e.target.value })} /></label>
        <label>Notes / référence du document<input maxLength={1000} value={invoiceDraft.notes} onChange={e => setInvoiceDraft({ ...invoiceDraft, notes: e.target.value })} /></label>
        <p className="workspace-card__notice">Total calculé : {money(String((Number(invoiceDraft.subtotal)||0)+(Number(invoiceDraft.taxAmount)||0)),invoiceDraft.currencyCode)}.</p>
        <button className="button" disabled={busy || !invoiceDraft.supplierId || !invoiceDraft.invoiceNumber.trim() || Number(invoiceDraft.subtotal) <= 0}>Enregistrer la facture</button>
      </form>}
    </section>

    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Dettes fournisseurs</p><h2>Factures et règlements</h2><p>Consultez le solde dû, les échéances et l’historique des paiements.</p></div><button type="button" className="button button--secondary" onClick={() => void load().catch(e => setError(e instanceof Error ? e.message : "Actualisation impossible."))}>Actualiser</button></div>
      <div className="inventory-list">{invoices.map(invoice => {
        const remaining = Math.max(0, Number(invoice.totalAmount)-Number(invoice.paidAmount));
        const draft = paymentDrafts[invoice.id] ?? { amount: remaining.toFixed(2), cashAccountId: accounts.find(a => a.currencyCode === invoice.currencyCode && a.isActive)?.id ?? "", method: "BANK_TRANSFER", reference: "" };
        const late = invoice.status !== "PAID" && invoice.status !== "VOIDED" && invoice.dueAt && new Date(invoice.dueAt).getTime() < Date.now();
        return <article className="purchase-order" key={invoice.id}>
          <div className="recipe-card__top"><div><strong>{invoice.invoiceNumber} · {invoice.supplier.name}</strong><small>{invoice.purchaseOrder ? `Commande ${invoice.purchaseOrder.orderNumber} · ` : ""}{invoice.currencyCode} · émise le {new Date(invoice.issuedAt).toLocaleDateString("fr-FR")}{invoice.dueAt ? ` · échéance ${new Date(invoice.dueAt).toLocaleDateString("fr-FR")}` : ""}</small></div><strong>{late ? "En retard" : invoice.status === "PAID" ? "Payée" : invoice.status === "PARTIALLY_PAID" ? "Partiellement payée" : invoice.status === "VOIDED" ? "Annulée" : "À payer"}</strong></div>
          <div className="finance-invoice__amounts"><span>Total : <strong>{money(invoice.totalAmount,invoice.currencyCode)}</strong></span><span>Payé : <strong>{money(invoice.paidAmount,invoice.currencyCode)}</strong></span><span>Reste dû : <strong>{money(String(remaining),invoice.currencyCode)}</strong></span></div>
          {invoice.payments.map(p => <div className="purchase-order__receipt" key={p.id}><small>{new Date(p.paidAt).toLocaleString("fr-FR")} · {p.method} · {p.cashAccount.name} · {p.reference ?? "Sans référence"} · {money(p.amount,invoice.currencyCode)}</small></div>)}
          {canManage && remaining > 0 && invoice.status !== "VOIDED" && <div className="finance-payment">
            <label>Montant<input inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={draft.amount} onChange={e => setPaymentDrafts(current => ({ ...current, [invoice.id]: { ...draft, amount: e.target.value } }))} /></label>
            <label>Compte<select value={draft.cashAccountId} onChange={e => setPaymentDrafts(current => ({ ...current, [invoice.id]: { ...draft, cashAccountId: e.target.value } }))}><option value="">Choisir un compte</option>{accounts.filter(a => a.isActive && a.currencyCode === invoice.currencyCode).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <label>Mode<select value={draft.method} onChange={e => setPaymentDrafts(current => ({ ...current, [invoice.id]: { ...draft, method: e.target.value } }))}><option value="BANK_TRANSFER">Virement</option><option value="CASH">Espèces</option><option value="CARD">Carte</option><option value="MOBILE_MONEY">Monnaie mobile</option><option value="OTHER">Autre</option></select></label>
            <label>Référence<input maxLength={120} value={draft.reference} onChange={e => setPaymentDrafts(current => ({ ...current, [invoice.id]: { ...draft, reference: e.target.value } }))} /></label>
            <button className="button" type="button" disabled={busy || !draft.cashAccountId || !draft.amount} onClick={() => void pay(invoice)}>Enregistrer le paiement</button>
          </div>}
        </article>;
      })}{!invoices.length && <p className="workspace-card__welcome">Aucune facture fournisseur enregistrée.</p>}</div>
    </section>

    <section className="workspace-card"><div className="recipe-heading"><div><p className="eyebrow">Journal de trésorerie</p><h2>Derniers mouvements</h2></div></div>
      <div className="inventory-list">{transactions.map(t => <div className="inventory-row" key={t.id}><div><strong>{t.description}</strong><small>{t.cashAccount.name} · {new Date(t.occurredAt).toLocaleString("fr-FR")} · {t.type === "EXPENSE" ? "Sortie" : "Entrée"}</small></div><strong>{t.type === "EXPENSE" ? "−" : "+"}{money(t.amount,t.currencyCode)}</strong></div>)}{!transactions.length && <p className="workspace-card__welcome">Aucun mouvement de trésorerie.</p>}</div>
    </section>
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p className="form-success" role="status">{message}</p>}
  </section>;
}
