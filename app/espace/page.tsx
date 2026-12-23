import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LogoutButton } from "../components/logout-button";
import { resolveSession, SESSION_COOKIE_NAME } from "@/src/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Espace commerce — CyberGrab",
  description: "Espace professionnel sécurisé CyberGrab.",
};

export default async function WorkspacePage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await resolveSession(token) : null;

  if (!session) redirect("/connexion");

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/">Cyber<span>Grab</span></Link>
        <LogoutButton />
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
