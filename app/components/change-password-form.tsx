"use client";

import { useState } from "react";
import type { FormEvent } from "react";

export function ChangePasswordForm() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (newPassword !== confirmation) {
      setError("La confirmation ne correspond pas au nouveau mot de passe.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error ?? "Modification impossible.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setMessage(data.message ?? "Mot de passe modifié. Reconnectez-vous.");
      window.location.assign("/connexion");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Modification impossible.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="user-management__form" onSubmit={submit}>
      <label className="form-field">
        <span>Mot de passe actuel</span>
        <input className="form-input" type="password" required maxLength={1024} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
      </label>
      <label className="form-field">
        <span>Nouveau mot de passe</span>
        <input className="form-input" type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
      </label>
      <label className="form-field">
        <span>Confirmer le nouveau mot de passe</span>
        <input className="form-input" type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
      </label>
      {error ? <p className="login-form__message" role="alert">{error}</p> : null}
      {message ? <p className="workspace-card__notice" role="status">{message}</p> : null}
      <button className="button button--primary" type="submit" disabled={saving}>
        {saving ? "Modification…" : "Modifier le mot de passe"}
      </button>
      <p className="login-form__footnote">Par sécurité, toutes les sessions ouvertes sur vos appareils seront révoquées.</p>
    </form>
  );
}
