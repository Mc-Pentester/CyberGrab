"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { openCommerceDatabase } from "@/src/offline/database";
import { enqueueLocalMutation, listLocalRecords, listOutboxJobs, claimNextOutboxJob, acknowledgeOutboxJob, markOutboxJobConflict, markOutboxJobFailed } from "@/src/offline/outbox";
import { applyProductPullPage, cacheProductSnapshots, getOrCreateDeviceId, getProductCursor, resolveProductConflict } from "@/src/offline/product-cache";
import type { LocalRecord, OutboxJob } from "@/src/offline/types";
import type { PushMutationResult, PullResponse } from "@/src/sync/protocol";

type Product = {
  id: string; name: string; description: string | null; category: string | null; sku: string | null; barcode: string | null;
  kind: "GOODS" | "SERVICE"; unit: string; price: string; currencyCode: string; trackInventory: boolean; status: "ACTIVE" | "ARCHIVED";
  version: number; serverVersion: number; updatedAt: string;
};
type Draft = Omit<Product, "id" | "version" | "serverVersion" | "updatedAt" | "description" | "category" | "sku" | "barcode"> & { description: string; category: string; sku: string; barcode: string };
const EMPTY: Draft = { name: "", description: "", category: "", sku: "", barcode: "", kind: "GOODS", unit: "unité", price: "", currencyCode: "", trackInventory: false, status: "ACTIVE" };

function toProduct(record: LocalRecord): Product | null {
  if (!record.data || typeof record.data !== "object" || Array.isArray(record.data)) return null;
  const data = record.data as Record<string, unknown>;
  if (typeof data.name !== "string") return null;
  return { id: record.id, name: data.name, description: typeof data.description === "string" ? data.description : null,
    category: typeof data.category === "string" ? data.category : null, sku: typeof data.sku === "string" ? data.sku : null,
    barcode: typeof data.barcode === "string" ? data.barcode : null, kind: data.kind === "SERVICE" ? "SERVICE" : "GOODS",
    unit: typeof data.unit === "string" ? data.unit : "unité", price: typeof data.price === "string" ? data.price : String(data.price ?? "0.00"),
    currencyCode: typeof data.currencyCode === "string" ? data.currencyCode : "", trackInventory: data.trackInventory === true,
    status: data.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE", version: record.version, serverVersion: record.serverVersion ?? 0,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : record.updatedAt };
}

export function ProductCatalogue({ commerceId, canManage, canArchive }: { commerceId: string; canManage: boolean; canArchive: boolean }) {
  const [db, setDb] = useState<IDBDatabase | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState(0);
  const [conflictJobs, setConflictJobs] = useState<OutboxJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refreshLocal = useCallback(async (database: IDBDatabase) => {
    const records = await listLocalRecords(database, "product");
    setProducts(records.filter((record) => !record.deleted).map(toProduct).filter((item): item is Product => item !== null));
    const jobs = await listOutboxJobs(database);
    setPending(jobs.filter((job) => job.entity === "product" && job.status !== "conflict").length);
    const unresolved = jobs.filter((job) => job.entity === "product" && job.status === "conflict");
    setConflicts(unresolved.length);
    setConflictJobs(unresolved);
  }, []);

  const syncProducts = useCallback(async (database: IDBDatabase) => {
    if (!navigator.onLine) return;
    setSyncing(true);
    try {
      const deviceId = await getOrCreateDeviceId(database);
      for (let count = 0; count < 50; count += 1) {
        const job = await claimNextOutboxJob(database, Date.now(), 30_000, "product");
        if (!job) break;
        try {
          const response = await fetch("/api/sync/products/push", { method: "POST", credentials: "same-origin", cache: "no-store",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({ protocolVersion: 1, deviceId, mutations: [{
              idempotencyKey: job.idempotencyKey, entity: job.entity, entityId: job.entityId, operation: job.operation,
              payload: job.payload, baseVersion: job.baseVersion, localVersion: job.localVersion,
            }] }) });
          const body = await response.json() as { results?: PushMutationResult[]; error?: string };
          if (!response.ok || !body.results?.[0]) {
            const reason = body.error ?? "Le serveur n’a pas confirmé la synchronisation.";
            if (response.status >= 400 && response.status < 500) await markOutboxJobConflict(database, job.id, job.leaseToken!, reason);
            else await markOutboxJobFailed(database, job.id, job.leaseToken!, reason);
            if (response.status >= 400 && response.status < 500) continue;
            throw new Error(reason);
          }
          const result = body.results[0];
          if (result.status === "rejected") {
            await markOutboxJobConflict(database, job.id, job.leaseToken!, result.message);
          } else if (result.status === "conflict") {
            await markOutboxJobConflict(database, job.id, job.leaseToken!, "Le produit a été modifié sur un autre appareil.");
          } else {
            await acknowledgeOutboxJob(database, job.id, job.leaseToken!, result.serverVersion);
          }
        } catch (cause) {
          const currentJobs = await listOutboxJobs(database);
          const stillProcessing = currentJobs.some((item) => item.id === job.id && item.status === "processing");
          if (stillProcessing) await markOutboxJobFailed(database, job.id, job.leaseToken!, cause instanceof Error ? cause.message : "Erreur de synchronisation.");
          throw cause;
        }
      }
      let cursor = await getProductCursor(database);
      for (let page = 0; page < 20; page += 1) {
        const url = new URL("/api/sync/products/pull", window.location.origin);
        if (cursor) url.searchParams.set("cursor", cursor);
        url.searchParams.set("limit", "200");
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("La récupération des changements catalogue a échoué.");
        const result = await response.json() as PullResponse;
        await applyProductPullPage(database, commerceId, result.changes, result.nextCursor);
        cursor = result.nextCursor;
        if (!result.hasMore) break;
      }
      setMessage("Catalogue synchronisé.");
    } finally {
      setSyncing(false);
      await refreshLocal(database);
    }
  }, [commerceId, refreshLocal]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setOnline(navigator.onLine);
    let database: IDBDatabase | null = null;
    try {
      database = await openCommerceDatabase(commerceId);
      setDb(database);
      await refreshLocal(database);
      if (navigator.onLine) {
        try {
          const response = await fetch("/api/products", { credentials: "same-origin", cache: "no-store" });
          if (response.ok) {
            const data = await response.json() as { products: Record<string, unknown>[] };
            await cacheProductSnapshots(database, commerceId, data.products);
          }
          await syncProducts(database);
        } catch {
          setMessage("Serveur indisponible : affichage des données locales.");
        }
      }
      await refreshLocal(database);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d’ouvrir le catalogue local.");
    } finally {
      setLoading(false);
    }
  }, [commerceId, refreshLocal, syncProducts]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onOnline = () => { setOnline(true); if (db) void syncProducts(db).catch((cause) => setError(cause instanceof Error ? cause.message : "Synchronisation impossible.")); };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [db, syncProducts]);

  function editProduct(product: Product) {
    setEditingId(product.id);
    setDraft({ name: product.name, description: product.description ?? "", category: product.category ?? "", sku: product.sku ?? "",
      barcode: product.barcode ?? "", kind: product.kind, unit: product.unit, price: product.price, currencyCode: product.currencyCode,
      trackInventory: product.trackInventory, status: product.status });
    setMessage(""); setError("");
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !canManage) return;
    setError(""); setMessage("");
    try {
      const id = editingId ?? crypto.randomUUID();
      const current = editingId ? (await listLocalRecords(db, "product")).find((item) => item.id === editingId) : undefined;
      await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: id, operation: editingId ? "update" : "create",
        payload: { ...draft, name: draft.name.trim(), description: draft.description.trim() || null, category: draft.category.trim() || null,
          sku: draft.sku.trim() || null, barcode: draft.barcode.trim() || null, price: draft.price.trim(), currencyCode: draft.currencyCode.trim().toUpperCase() },
        baseVersion: editingId ? current?.serverVersion ?? null : 0, expectedLocalVersion: editingId ? current?.version : undefined });
      setDraft(EMPTY); setEditingId(null);
      await refreshLocal(db);
      setMessage(navigator.onLine ? "Produit enregistré localement ; synchronisation en cours." : "Produit enregistré hors ligne. Il sera synchronisé à la reconnexion.");
      if (navigator.onLine) await syncProducts(db);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible.");
    }
  }

  async function resolveConflict(productId: string, choice: "local" | "server") {
    if (!db || !navigator.onLine) return;
    setError(""); setMessage("");
    try {
      const response = await fetch("/api/products", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Impossible de récupérer la version serveur pour arbitrer le conflit.");
      const data = await response.json() as { products: Record<string, unknown>[] };
      const remote = data.products.find((item) => item.id === productId) ?? null;
      await resolveProductConflict(db, commerceId, productId, remote, choice);
      await refreshLocal(db);
      if (choice === "local") await syncProducts(db);
      else setMessage("La version du serveur a été conservée sur cet appareil.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Résolution du conflit impossible.");
    }
  }

  async function archiveProduct(product: Product) {
    if (!db || !canArchive) return;
    if (!window.confirm("Archiver « " + product.name + " » ?")) return;
    try {
      const current = (await listLocalRecords(db, "product")).find((item) => item.id === product.id);
      if (!current) return;
      await enqueueLocalMutation(db, commerceId, { entity: "product", entityId: product.id, operation: "update", payload: { name: product.name, description: product.description, category: product.category, sku: product.sku, barcode: product.barcode, kind: product.kind, unit: product.unit, price: product.price, currencyCode: product.currencyCode, trackInventory: product.trackInventory, status: "ARCHIVED" },
        baseVersion: current.serverVersion, expectedLocalVersion: current.version });
      await refreshLocal(db);
      if (navigator.onLine) await syncProducts(db);
      else setMessage("Archivage enregistré hors ligne et en attente de synchronisation.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Archivage impossible."); }
  }

  const visible = products.filter((product) => (showArchived || product.status === "ACTIVE") &&
    [product.name, product.sku ?? "", product.barcode ?? "", product.category ?? ""].join(" ").toLocaleLowerCase().includes(filter.toLocaleLowerCase()));

  return (
    <div className="product-catalogue">
      <div className="catalogue-status" role="status">
        <span className={online ? "status-dot status-dot--online" : "status-dot"} />
        {online ? "En ligne" : "Hors ligne"} · {pending} modification{pending > 1 ? "s" : ""} en attente · {conflicts} conflit{conflicts > 1 ? "s" : ""} à résoudre
        {syncing ? " · Synchronisation…" : ""}
        <button className="button button--secondary" type="button" disabled={!online || syncing} onClick={() => db && void syncProducts(db)}>Synchroniser</button>
      </div>
      {canManage ? <section className="workspace-card product-form-card">
        <p className="eyebrow">{editingId ? "Modifier la fiche" : "Catalogue commercial"}</p>
        <h2>{editingId ? "Modifier un produit ou service" : "Ajouter un produit ou service"}</h2>
        <form className="product-form" onSubmit={saveProduct}>
          <label className="form-field product-form__wide"><span>Nom *</span><input className="form-input" required maxLength={160} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="form-field"><span>Type</span><select className="form-input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Draft["kind"] })}><option value="GOODS">Produit</option><option value="SERVICE">Service</option></select></label>
          <label className="form-field"><span>Catégorie</span><input className="form-input" maxLength={100} value={draft.category ?? ""} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></label>
          <label className="form-field"><span>Référence / SKU</span><input className="form-input" maxLength={80} value={draft.sku ?? ""} onChange={(e) => setDraft({ ...draft, sku: e.target.value })} /></label>
          <label className="form-field"><span>Code-barres</span><input className="form-input" maxLength={100} value={draft.barcode ?? ""} onChange={(e) => setDraft({ ...draft, barcode: e.target.value })} /></label>
          <label className="form-field"><span>Prix *</span><input className="form-input" type="number" min="0" step="0.01" required value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} /></label>
          <label className="form-field"><span>Devise (ISO 4217) *</span><input className="form-input" required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" placeholder="HTG, USD, EUR…" value={draft.currencyCode} onChange={(e) => setDraft({ ...draft, currencyCode: e.target.value.toUpperCase() })} /></label>
          <label className="form-field"><span>Unité</span><input className="form-input" required maxLength={32} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} placeholder="unité, kg, litre…" /></label>
          <label className="form-field product-form__wide"><span>Description</span><textarea className="form-input" maxLength={2000} rows={3} value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
          <label className="product-check"><input type="checkbox" checked={draft.trackInventory} onChange={(e) => setDraft({ ...draft, trackInventory: e.target.checked })} /> Suivi de stock (préparation du module inventaire)</label>
          <div className="product-form__actions"><button className="button button--primary" type="submit">{editingId ? "Enregistrer les changements" : "Ajouter au catalogue"}</button>{editingId ? <button className="button button--secondary" type="button" onClick={() => { setEditingId(null); setDraft(EMPTY); }}>Annuler</button> : null}</div>
        </form>
      </section> : null}
      {conflictJobs.length > 0 ? <section className="workspace-card product-conflicts" aria-labelledby="product-conflicts-title">
        <p className="eyebrow">Synchronisation</p><h2 id="product-conflicts-title">Conflits à résoudre ({conflicts})</h2>
        <p className="workspace-card__welcome">Choisissez explicitement quelle version conserver. Aucun écrasement automatique n’est effectué.</p>
        {[...new Set(conflictJobs.map((job) => job.entityId))].map((productId) => {
          const job = conflictJobs.find((item) => item.entityId === productId);
          const localName = job?.payload && typeof job.payload === "object" && !Array.isArray(job.payload) && typeof job.payload.name === "string" ? job.payload.name : productId;
          return <article className="product-conflict-row" key={productId}>
            <div><strong>{localName}</strong><small>{job?.lastError ?? "Modification concurrente détectée."}</small></div>
            <div className="product-row__actions"><button className="button button--secondary" type="button" disabled={!online || syncing} onClick={() => void resolveConflict(productId, "server")}>Accepter serveur</button><button className="button button--primary" type="button" disabled={!online || syncing} onClick={() => void resolveConflict(productId, "local")}>Garder ma version</button></div>
          </article>;
        })}
      </section> : null}
      <section className="workspace-card product-list-card">
        <div className="product-list-heading"><div><p className="eyebrow">Référentiel du commerce</p><h2>Produits et services</h2></div><span>{visible.length} élément{visible.length > 1 ? "s" : ""}</span></div>
        <div className="product-list-filters"><label className="form-field"><span>Rechercher</span><input className="form-input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Nom, référence, code-barres…" /></label><label className="product-check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Afficher les produits archivés</label></div>
        {loading ? <p role="status">Chargement du catalogue…</p> : null}
        {!loading && visible.length === 0 ? <p>Aucun produit ne correspond à cette recherche. Les données locales restent consultables hors ligne.</p> : null}
        <div className="product-list">{visible.map((product) => <article className="product-row" key={product.id}>
          <div className="product-row__main"><strong>{product.name}</strong><span>{product.category || (product.kind === "SERVICE" ? "Service" : "Sans catégorie")} · {product.sku || "Sans référence"}{product.barcode ? " · " + product.barcode : ""}</span><small>{product.status === "ARCHIVED" ? "Archivé" : product.trackInventory ? "Suivi de stock activé" : "Catalogue"}</small></div>
          <div className="product-row__price"><strong>{product.price} {product.currencyCode}</strong><small>par {product.unit}</small></div>
          {canManage && product.status === "ACTIVE" ? <div className="product-row__actions"><button className="button button--secondary" type="button" onClick={() => editProduct(product)}>Modifier</button>{canArchive ? <button className="button button--secondary" type="button" onClick={() => void archiveProduct(product)}>Archiver</button> : null}</div> : null}
        </article>)}</div>
      </section>
      {error ? <p className="login-form__message" role="alert">{error}</p> : null}
      {message ? <p className="workspace-card__notice" role="status">{message}</p> : null}
    </div>
  );
}
