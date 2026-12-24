"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function LogoutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json() as { authenticated?: boolean; error?: string };
      if (!response.ok || data.authenticated !== false) {
        setError(data.error ?? "La déconnexion n’a pas abouti. Réessayez.");
        return;
      }
      router.replace("/connexion");
      router.refresh();
    } catch {
      setError("Serveur inaccessible : la session n’a pas pu être révoquée.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="logout-control">
      <button className="button button--secondary" type="button" onClick={logout} disabled={loading}>
        {loading ? "Déconnexion…" : "Se déconnecter"}
      </button>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}
