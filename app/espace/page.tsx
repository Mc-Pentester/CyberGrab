import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "../components/logout-button";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Espace commerce — CyberGrab",
  description: "Espace professionnel sécurisé CyberGrab.",
};

export default async function WorkspacePage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/">Cyber<span>Grab</span></Link>
        <div className="workspace-header__actions">
          {hasPermission(session.membership.role, "users.read") ? (
            <Link className="button button--secondary" href="/espace/utilisateurs">Utilisateurs</Link>
          ) : null}
          {hasPermission(session.membership.role, "dining.read") ? (<Link className="button button--secondary" href="/espace/salle">Salles et tables</Link>) : null}
          {hasPermission(session.membership.role, "orders.read") ? (
            <Link className="button button--secondary" href="/espace/commandes">Commandes</Link>
          ) : null}
          {hasPermission(session.membership.role, "customers.read") ? (
            <Link className="button button--secondary" href="/espace/clients">Clients</Link>
          ) : null}
          {hasPermission(session.membership.role, "products.read") ? (
            <Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link>
          ) : null}
          {hasPermission(session.membership.role, "inventory.read") ? (
            <Link className="button button--secondary" href="/espace/stocks">Stocks</Link>
          ) : null}
          {hasPermission(session.membership.role, "finance.read") ? (
            <Link className="button button--secondary" href="/espace/finances">Finances fournisseurs</Link>
          ) : null}
          {hasPermission(session.membership.role, "audit.read") ? (
            <Link className="button button--secondary" href="/espace/journal">Journal d’audit</Link>
          ) : null}
          <Link className="button button--secondary" href="/espace/compte">Mon compte</Link>
          <LogoutButton />
        </div>
      </header>
      <section className="workspace-card" aria-labelledby="workspace-title">
        <p className="eyebrow">Espace professionnel</p>
        <h1 id="workspace-title">{session.commerce.name}</h1>
        <p className="workspace-card__welcome">Bienvenue, {session.user.displayName || session.user.email}.</p>
        <dl className="workspace-details">
          <div><dt>Compte</dt><dd>{session.user.email}</dd></div>
          <div><dt>Rôle</dt><dd>{session.membership.role}</dd></div>
          <div><dt>Identifiant commerce</dt><dd>{session.commerce.slug}</dd></div>
        </dl>
        <p className="workspace-card__notice">Votre espace est sécurisé. Les modules de gestion seront activés progressivement pour votre commerce.</p>
      </section>
    </main>
  );
}
