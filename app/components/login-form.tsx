"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";

type SessionResponse = {
  authenticated?: boolean;
  error?: string;
};

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [commerceSlug, setCommerceSlug] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/session", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json() as SessionResponse;
      if (!response.ok) throw new Error(data.error ?? "Impossible de vérifier la session.");
      if (data.authenticated) router.replace("/espace");
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage("La session ne peut pas être vérifiée pour le moment. Vérifiez votre connexion puis réessayez.");
    }).finally(() => setCheckingSession(false));
    return () => controller.abort();
  }, [router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, commerceSlug }),
      });
      const data = await response.json() as SessionResponse;
      if (!response.ok || !data.authenticated) {
        setMessage(data.error ?? "Connexion impossible. Vérifiez vos informations.");
        return;
      }
      router.replace("/espace");
      router.refresh();
    } catch {
      setMessage("Connexion au serveur impossible. Aucun accès hors ligne n'est accordé.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="login-form" onSubmit={handleSubmit}>
      <div className="login-form__intro">
        <p className="eyebrow">Espace professionnel</p>
        <h2>Connectez-vous à votre commerce</h2>
        <p>Utilisez les identifiants qui vous ont été communiqués par l’administrateur de votre commerce.</p>
      </div>

      <label className="form-field">
        <span>Identifiant du commerce</span>
        <input
          className="form-input"
          name="commerceSlug"
          autoComplete="organization"
          required
          maxLength={64}
          value={commerceSlug}
          onChange={(event) => setCommerceSlug(event.target.value)}
          placeholder="ex. mon-commerce"
        />
      </label>

      <label className="form-field">
        <span>Adresse e-mail</span>
        <input
          className="form-input"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="vous@commerce.com"
        />
      </label>

      <label className="form-field">
        <span>Mot de passe</span>
        <input
          className="form-input"
          type={showPassword ? "text" : "password"}
          name="password"
          autoComplete="current-password"
          required
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Votre mot de passe"
        />
      </label>

      <label className="login-form__toggle">
        <input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} />
        Afficher le mot de passe
      </label>

      {message ? <p className="login-form__message" role="alert">{message}</p> : null}
      <button className="button button--primary login-form__submit" type="submit" disabled={loading || checkingSession}>
        {checkingSession ? "Vérification de la session…" : loading ? "Connexion…" : "Se connecter"}
      </button>
      <p className="login-form__footnote">La connexion nécessite un accès au serveur. Les identifiants ne sont jamais enregistrés sur cet appareil.</p>
    </form>
  );
}
