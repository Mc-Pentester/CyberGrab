import Link from "next/link";
import { redirect } from "next/navigation";
import { AuditLog } from "@/app/components/audit-log";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Journal d’audit — CyberGrab",
  description: "Historique sécurisé des actions effectuées dans le commerce.",
};

export default async function AuditLogPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "audit.read")) redirect("/espace");

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
        <div className="workspace-header__actions">
          <Link className="button button--secondary" href="/espace/utilisateurs">Utilisateurs</Link>
          <Link className="button button--secondary" href="/espace">Accueil</Link>
        </div>
      </header>
      <section className="workspace-card workspace-card--intro">
        <p className="eyebrow">Sécurité et traçabilité</p>
        <h1>Journal d’audit</h1>
        <p className="workspace-card__welcome">Consultez les événements enregistrés pour {session.commerce.name}. Les entrées sont consultables uniquement et ne peuvent pas être modifiées depuis l’application.</p>
      </section>
      <AuditLog />
    </main>
  );
}
