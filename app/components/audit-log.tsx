"use client";

import { useCallback, useEffect, useState } from "react";

type AuditEntry = {
  id: string;
  actor: { displayName: string; email: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  createdAt: string;
};
type AuditResponse = { entries: AuditEntry[]; page: number; pageSize: number; total: number; totalPages: number; error?: string };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
function describeMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return Object.entries(value as Record<string, unknown>)
    .map(([key, item]) => key + " : " + (typeof item === "string" || typeof item === "number" || typeof item === "boolean" ? String(item) : JSON.stringify(item)))
    .join(" · ");
}

export function AuditLog() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (nextPage: number) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(nextPage), pageSize: "25" });
    if (search.trim()) params.set("search", search.trim());
    if (action) params.set("action", action);
    if (entityType) params.set("entityType", entityType);
    if (from) params.set("from", new Date(from + "T00:00:00").toISOString());
    if (to) params.set("to", new Date(to + "T23:59:59.999").toISOString());
    try {
      const response = await fetch("/api/audit-logs?" + params.toString(), {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json() as AuditResponse;
      if (!response.ok) throw new Error(data.error ?? "Impossible de charger le journal.");
      setEntries(data.entries);
      setPage(data.page);
      setTotal(data.total);
      setTotalPages(data.totalPages);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger le journal.");
    } finally {
      setLoading(false);
    }
  }, [search, action, entityType, from, to]);

  useEffect(() => { void load(1); }, [load]);

  return (
    <section className="workspace-card audit-log">
      <div className="audit-log__filters">
        <label className="form-field audit-log__search">
          <span>Recherche</span>
          <input className="form-input" value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} placeholder="Action, module ou identifiant…" />
        </label>
        <label className="form-field">
          <span>Action exacte</span>
          <input className="form-input" value={action} maxLength={120} onChange={(event) => setAction(event.target.value)} placeholder="user.membership.create" />
        </label>
        <label className="form-field">
          <span>Type d’entité</span>
          <select className="form-input" value={entityType} onChange={(event) => setEntityType(event.target.value)}>
            <option value="">Tous</option>
            <option value="user">Utilisateur</option>
            <option value="membership">Accès / adhésion</option>
            <option value="commerce">Commerce</option>
          </select>
        </label>
        <label className="form-field">
          <span>Depuis</span>
          <input className="form-input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="form-field">
          <span>Jusqu’au</span>
          <input className="form-input" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <button className="button button--secondary" type="button" onClick={() => void load(1)} disabled={loading}>Appliquer les filtres</button>
      </div>
      <div className="audit-log__summary">
        <strong>{total} événement{total > 1 ? "s" : ""}</strong>
        <span>Journal en lecture seule · données du commerce courant</span>
      </div>
      {loading ? <p role="status">Chargement du journal…</p> : null}
      {error ? <p className="login-form__message" role="alert">{error}</p> : null}
      {!loading && !error && entries.length === 0 ? <p>Aucun événement ne correspond aux filtres.</p> : null}
      <div className="audit-log__entries">
        {entries.map((entry) => (
          <article className="audit-log__entry" key={entry.id}>
            <div className="audit-log__entry-heading">
              <strong>{entry.action}</strong>
              <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
            </div>
            <p>{entry.actor ? entry.actor.displayName + " · " + entry.actor.email : "Système / action sans acteur"}</p>
            <p>Entité : {entry.entityType}{entry.entityId ? " · " + entry.entityId : ""}</p>
            {describeMetadata(entry.metadata) ? <small>{describeMetadata(entry.metadata)}</small> : null}
          </article>
        ))}
      </div>
      <div className="audit-log__pagination">
        <button className="button button--secondary" type="button" disabled={loading || page <= 1} onClick={() => void load(page - 1)}>Précédent</button>
        <span>Page {page} / {Math.max(totalPages, 1)}</span>
        <button className="button button--secondary" type="button" disabled={loading || page >= totalPages} onClick={() => void load(page + 1)}>Suivant</button>
      </div>
    </section>
  );
}
