"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

type StockItem = { productId: string; productName: string; unit: string; quantity: string };
type Supplier = { id: string; name: string; contactName: string | null; phone: string | null; email: string | null; isActive: boolean };
type OrderLine = { id: string; productId: string; orderedQuantity: string; receivedQuantity: string; unitCost: string; product: { id: string; name: string; unit: string } };
type ReceiptLine = { id: string; productId: string; quantity: string; unitCost: string };
type Receipt = { id: string; createdAt: string; lines: ReceiptLine[] };
type PurchaseOrder = { id: string; orderNumber: string; status: string; currencyCode: string; expectedAt: string | null; createdAt: string; supplier: { id: string; name: string }; lines: OrderLine[]; receipts: Receipt[] };
type DraftLine = { productId: string; quantity: string; unitCost: string };
type PendingReceipt = { idempotencyKey: string; lines: Array<{ lineId: string; quantity: string }> };

const emptyLine = (): DraftLine => ({ productId: "", quantity: "1", unitCost: "0" });

export function PurchaseManagement({ canEdit }: { canEdit: boolean }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<StockItem[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [supplierDraft, setSupplierDraft] = useState({ name: "", contactName: "", phone: "", email: "" });
  const [orderDraft, setOrderDraft] = useState({ supplierId: "", currencyCode: "HTG", expectedAt: "", notes: "" });
  const [orderLines, setOrderLines] = useState<DraftLine[]>([emptyLine()]);
  const [receiptQuantities, setReceiptQuantities] = useState<Record<string, string>>({});
  const [pendingReceipts, setPendingReceipts] = useState<Record<string, PendingReceipt>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [supplierResponse, orderResponse, stockResponse] = await Promise.all([
      fetch("/api/inventory/suppliers", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/inventory/purchase-orders", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/inventory", { credentials: "same-origin", cache: "no-store" })
    ]);
    const [supplierBody, orderBody, stockBody] = await Promise.all([
      supplierResponse.json(), orderResponse.json(), stockResponse.json()
    ]) as [{ suppliers?: Supplier[]; error?: string }, { orders?: PurchaseOrder[]; error?: string }, { items?: StockItem[]; error?: string }];
    if (!supplierResponse.ok) throw new Error(supplierBody.error ?? "Chargement des fournisseurs impossible.");
    if (!orderResponse.ok) throw new Error(orderBody.error ?? "Chargement des commandes impossible.");
    if (!stockResponse.ok) throw new Error(stockBody.error ?? "Chargement des articles impossible.");
    setSuppliers(supplierBody.suppliers ?? []);
    setOrders(orderBody.orders ?? []);
    setProducts(stockBody.items ?? []);
    setOrderDraft(current => ({ ...current, supplierId: current.supplierId || supplierBody.suppliers?.[0]?.id || "" }));
    setOrderLines(current => current.map(line => line.productId ? line : ({ ...line, productId: stockBody.items?.[0]?.productId ?? "" })));
  }, []);

  useEffect(() => { void load().catch(cause => setError(cause instanceof Error ? cause.message : "Approvisionnements indisponibles.")); }, [load]);

  async function createSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/inventory/suppliers", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(supplierDraft)
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Création du fournisseur impossible.");
      setSupplierDraft({ name: "", contactName: "", phone: "", email: "" });
      await load(); setMessage("Fournisseur ajouté.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Création impossible."); }
    finally { setBusy(false); }
  }

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/inventory/purchase-orders", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...orderDraft, lines: orderLines })
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Création de la commande impossible.");
      setOrderLines([emptyLine()]); setOrderDraft(current => ({ ...current, notes: "", expectedAt: "" }));
      await load(); setMessage("Commande d’approvisionnement créée.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Création impossible."); }
    finally { setBusy(false); }
  }

  async function receive(order: PurchaseOrder) {
    if (!canEdit || busy) return;
    setError(""); setMessage("");
    const existing = pendingReceipts[order.id];
    const pending: PendingReceipt = existing ?? {
      idempotencyKey: crypto.randomUUID(),
      lines: order.lines.map(line => ({ lineId: line.id, quantity: (receiptQuantities[line.id] ?? "").trim() }))
        .filter(line => line.quantity && Number(line.quantity) > 0)
    };
    if (!pending.lines.length) { setError("Saisissez au moins une quantité à réceptionner."); return; }
    if (!existing) setPendingReceipts(current => ({ ...current, [order.id]: pending }));
    setBusy(true);
    try {
      const response = await fetch(`/api/inventory/purchase-orders/${encodeURIComponent(order.id)}/receipts`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending)
      });
      const body = await response.json() as { error?: string; receipt?: { status: string } };
      if (!response.ok) throw new Error(body.error ?? "Réception impossible.");
      setPendingReceipts(current => { const next = { ...current }; delete next[order.id]; return next; });
      setReceiptQuantities(current => {
        const next = { ...current };
        for (const line of pending.lines) delete next[line.lineId];
        return next;
      });
      await load(); setMessage(body.receipt?.status === "RECEIVED" ? "Commande entièrement réceptionnée : stock mis à jour." : "Réception partielle enregistrée : stock mis à jour.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Réception impossible. Réessayez sans modifier les quantités."); }
    finally { setBusy(false); }
  }

  return <section className="purchase-management">
    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Approvisionnement</p><h2>Fournisseurs</h2><p>Conservez les coordonnées des fournisseurs de vos ingrédients et marchandises.</p></div></div>
      {canEdit && <form className="inventory-form" onSubmit={createSupplier}>
        <h2>Ajouter un fournisseur</h2>
        <label>Nom du fournisseur<input required maxLength={160} value={supplierDraft.name} onChange={e => setSupplierDraft({ ...supplierDraft, name: e.target.value })} /></label>
        <label>Personne à contacter<input maxLength={120} value={supplierDraft.contactName} onChange={e => setSupplierDraft({ ...supplierDraft, contactName: e.target.value })} /></label>
        <label>Téléphone<input maxLength={40} value={supplierDraft.phone} onChange={e => setSupplierDraft({ ...supplierDraft, phone: e.target.value })} /></label>
        <label>Courriel<input type="email" maxLength={254} value={supplierDraft.email} onChange={e => setSupplierDraft({ ...supplierDraft, email: e.target.value })} /></label>
        <button className="button" disabled={busy || !supplierDraft.name.trim()}>Enregistrer le fournisseur</button>
      </form>}
      <div className="inventory-list">
        {suppliers.map(supplier => <div className="inventory-row" key={supplier.id}><div><strong>{supplier.name}</strong><small>{[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(" · ") || "Aucune coordonnée complémentaire"}</small></div><strong>{supplier.isActive ? "Actif" : "Inactif"}</strong></div>)}
        {!suppliers.length && <p className="workspace-card__welcome">Aucun fournisseur enregistré.</p>}
      </div>
    </section>

    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Commandes fournisseurs</p><h2>Nouvelle commande</h2><p>Les quantités ne rejoignent le stock qu’au moment de leur réception.</p></div></div>
      {canEdit && <form className="inventory-form" onSubmit={createOrder}>
        <h2>Informations de la commande</h2>
        <label>Fournisseur<select required value={orderDraft.supplierId} onChange={e => setOrderDraft({ ...orderDraft, supplierId: e.target.value })}><option value="">Choisir un fournisseur</option>{suppliers.filter(s => s.isActive).map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Devise<select value={orderDraft.currencyCode} onChange={e => setOrderDraft({ ...orderDraft, currencyCode: e.target.value })}><option value="HTG">HTG</option><option value="USD">USD</option></select></label>
        <label>Date prévue<input type="date" value={orderDraft.expectedAt} onChange={e => setOrderDraft({ ...orderDraft, expectedAt: e.target.value })} /></label>
        <label>Notes<input maxLength={1000} value={orderDraft.notes} onChange={e => setOrderDraft({ ...orderDraft, notes: e.target.value })} /></label>
        <div className="recipe-lines"><div className="recipe-lines__heading"><strong>Articles commandés</strong><button type="button" className="button button--secondary" onClick={() => setOrderLines(current => [...current, emptyLine()])}>Ajouter une ligne</button></div>
          {orderLines.map((line, index) => <div className="recipe-line" key={index}>
            <label>Article<select required value={line.productId} onChange={e => setOrderLines(current => current.map((item, i) => i === index ? { ...item, productId: e.target.value } : item))}><option value="">Choisir un article</option>{products.map(product => <option value={product.productId} key={product.productId}>{product.productName} ({product.unit})</option>)}</select></label>
            <label>Quantité<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,3})?" value={line.quantity} onChange={e => setOrderLines(current => current.map((item, i) => i === index ? { ...item, quantity: e.target.value } : item))} /></label>
            <label>Coût unitaire<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" value={line.unitCost} onChange={e => setOrderLines(current => current.map((item, i) => i === index ? { ...item, unitCost: e.target.value } : item))} /></label>
            {orderLines.length > 1 && <button type="button" className="button button--secondary" onClick={() => setOrderLines(current => current.filter((_, i) => i !== index))}>Retirer</button>}
          </div>)}
        </div>
        <button className="button" disabled={busy || !suppliers.some(s => s.id === orderDraft.supplierId && s.isActive) || !products.length}>Créer la commande</button>
      </form>}
      {!suppliers.length && <p className="workspace-card__notice">Ajoutez d’abord un fournisseur pour créer une commande.</p>}
      {!products.length && <p className="workspace-card__notice">Ajoutez des articles actifs suivis en stock dans le catalogue.</p>}
    </section>

    <section className="workspace-card">
      <div className="recipe-heading"><div><p className="eyebrow">Suivi des achats</p><h2>Commandes et réceptions</h2><p>Enregistrez les réceptions totales ou partielles. Chaque réception augmente le stock une seule fois.</p></div><button type="button" className="button button--secondary" onClick={() => void load().catch(cause => setError(cause instanceof Error ? cause.message : "Actualisation impossible."))}>Actualiser</button></div>
      <div className="inventory-list">
        {orders.map(order => {
          const receivable = order.status === "ORDERED" || order.status === "PARTIALLY_RECEIVED";
          return <article className="purchase-order" key={order.id}>
            <div className="recipe-card__top"><div><strong>{order.orderNumber} · {order.supplier.name}</strong><small>{order.currencyCode} · {new Date(order.createdAt).toLocaleDateString("fr-FR")}{order.expectedAt ? ` · prévue le ${new Date(order.expectedAt).toLocaleDateString("fr-FR")}` : ""}</small></div><strong>{order.status === "RECEIVED" ? "Réceptionnée" : order.status === "PARTIALLY_RECEIVED" ? "Partielle" : order.status === "CANCELLED" ? "Annulée" : "Commandée"}</strong></div>
            {order.receipts?.length > 0 && <div className="purchase-order__history">
              <strong>Historique des réceptions</strong>
              {order.receipts.map(receipt => <div className="purchase-order__receipt" key={receipt.id}>
                <small>{new Date(receipt.createdAt).toLocaleString("fr-FR")}</small>
                {receipt.lines.map(line => {
                  const product = order.lines.find(item => item.id === line.productId || item.productId === line.productId);
                  return <small key={line.id}>{product?.product.name ?? "Article"} : +{line.quantity} · coût unitaire {line.unitCost} {order.currencyCode}</small>;
                })}
              </div>)}
            </div>}
            {order.lines.map(line => {
              const remaining = Math.max(0, Number(line.orderedQuantity) - Number(line.receivedQuantity));
              return <div className="purchase-order__line" key={line.id}>
                <div><strong>{line.product.name}</strong><small>Commandé : {line.orderedQuantity} {line.product.unit} · Reçu : {line.receivedQuantity} · Coût : {line.unitCost} {order.currencyCode}</small></div>
                {receivable && canEdit && <label>À recevoir<input aria-label={`Quantité à recevoir pour ${line.product.name}`} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,3})?" max={remaining} value={receiptQuantities[line.id] ?? ""} placeholder={remaining.toFixed(3)} onChange={e => setReceiptQuantities(current => ({ ...current, [line.id]: e.target.value }))} /></label>}
              </div>;
            })}
            {receivable && canEdit && <button type="button" className="button" disabled={busy} onClick={() => void receive(order)}>Enregistrer la réception</button>}
          </article>;
        })}
        {!orders.length && <p className="workspace-card__welcome">Aucune commande d’approvisionnement pour le moment.</p>}
      </div>
    </section>
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p className="form-success" role="status">{message}</p>}
  </section>;
}
