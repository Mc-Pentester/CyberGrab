"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { MembershipRole } from "@prisma/client";

type ManagedUser = {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string;
  role: MembershipRole;
  active: boolean;
  createdAt: string;
};

const ROLE_LABELS: Record<MembershipRole, string> = {
  OWNER: "Propriétaire",
  ADMIN: "Administrateur",
  MANAGER: "Responsable",
  STAFF: "Employé",
};

export function UserManagement({ assignableRoles, manageableTargetRoles, currentUserId }: {
  assignableRoles: MembershipRole[];
  manageableTargetRoles: MembershipRole[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { role: MembershipRole; active: boolean }>>({});
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<MembershipRole>(assignableRoles[0] ?? "STAFF");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/users", { cache: "no-store", credentials: "same-origin" });
      const data = await response.json() as { users?: ManagedUser[]; error?: string };
      if (!response.ok || !data.users) throw new Error(data.error ?? "Chargement impossible.");
      setUsers(data.users);
      setDrafts(Object.fromEntries(data.users.map((user) => [
        user.membershipId,
        { role: user.role, active: user.active },
      ])));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chargement impossible.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadUsers(); }, [loadUsers]);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, displayName, password, role }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Création impossible.");
      setEmail("");
      setDisplayName("");
      setPassword("");
      setMessage("Compte ajouté au commerce.");
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Création impossible.");
    } finally {
      setSaving(false);
    }
  }

  async function saveUser(user: ManagedUser) {
    const draft = drafts[user.membershipId];
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/users/" + encodeURIComponent(user.membershipId), {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Modification impossible.");
      setMessage("Autorisations mises à jour. La session de cet utilisateur a été révoquée.");
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Modification impossible.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="user-management">
      <section className="workspace-card user-management__create">
        <p className="eyebrow">Nouveau compte</p>
        <h2>Ajouter un utilisateur</h2>
        <p className="workspace-card__notice">Le mot de passe initial est utilisé uniquement si cette adresse e-mail ne possède pas encore de compte CyberGrab.</p>
        <form className="user-management__form" onSubmit={createUser}>
          <label className="form-field">
            <span>Nom complet</span>
            <input className="form-input" required maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" />
          </label>
          <label className="form-field">
            <span>Adresse e-mail</span>
            <input className="form-input" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          </label>
          <label className="form-field">
            <span>Mot de passe initial</span>
            <input className="form-input" type="password" required minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
            <small>12 à 128 caractères. À communiquer à l'utilisateur de façon sécurisée.</small>
          </label>
          <label className="form-field">
            <span>Rôle</span>
            <select className="form-input" value={role} onChange={(event) => setRole(event.target.value as MembershipRole)}>
              {assignableRoles.map((item) => <option key={item} value={item}>{ROLE_LABELS[item]}</option>)}
            </select>
          </label>
          <button className="button button--primary" type="submit" disabled={saving || assignableRoles.length === 0}>
            {saving ? "Enregistrement…" : "Créer le compte"}
          </button>
        </form>
      </section>

      <section className="workspace-card">
        <div className="user-management__heading">
          <div>
            <p className="eyebrow">Accès au commerce</p>
            <h2>Utilisateurs et rôles</h2>
          </div>
          <button className="button button--secondary" type="button" onClick={() => void loadUsers()} disabled={loading}>Actualiser</button>
        </div>
        {loading ? <p role="status">Chargement des utilisateurs…</p> : null}
        {!loading && users.length === 0 ? <p>Aucun utilisateur trouvé.</p> : null}
        <div className="user-management__list">
          {users.map((user) => {
            const draft = drafts[user.membershipId] ?? { role: user.role, active: user.active };
            const isSelf = user.userId === currentUserId;
            const isOwner = user.role === "OWNER";
            const canEdit = !isSelf && manageableTargetRoles.includes(user.role);
            const changed = draft.role !== user.role || draft.active !== user.active;
            return (
              <article className="user-management__row" key={user.membershipId}>
                <div className="user-management__identity">
                  <strong>{user.displayName}</strong>
                  <span>{user.email}</span>
                  <small>{ROLE_LABELS[user.role]} · {user.active ? "Actif" : "Désactivé"}</small>
                </div>
                <div className="user-management__controls">
                  <label className="form-field">
                    <span>Rôle</span>
                    <select
                      className="form-input"
                      value={draft.role}
                      disabled={!canEdit || !assignableRoles.includes(user.role) || saving}
                      onChange={(event) => setDrafts((previous) => ({
                        ...previous,
                        [user.membershipId]: { ...draft, role: event.target.value as MembershipRole },
                      }))}
                    >
                      {[user.role, ...assignableRoles].filter((value, index, values) => values.indexOf(value) === index).map((item) => (
                        <option key={item} value={item}>{ROLE_LABELS[item]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="user-management__active">
                    <input
                      type="checkbox"
                      checked={draft.active}
                      disabled={!canEdit || !assignableRoles.includes(user.role) || saving}
                      onChange={(event) => setDrafts((previous) => ({
                        ...previous,
                        [user.membershipId]: { ...draft, active: event.target.checked },
                      }))}
                    />
                    Accès actif
                  </label>
                  <button className="button button--secondary" type="button" disabled={!canEdit || !changed || saving} onClick={() => void saveUser(user)}>
                    Enregistrer
                  </button>
                </div>
                {isSelf ? <small>Votre propre compte ne peut pas être modifié ici.</small> : null}
                {isOwner ? <small>Le compte propriétaire est protégé.</small> : null}
              </article>
            );
          })}
        </div>
      </section>
      {error ? <p className="login-form__message" role="alert">{error}</p> : null}
      {message ? <p className="workspace-card__notice" role="status">{message}</p> : null}
    </div>
  );
}
