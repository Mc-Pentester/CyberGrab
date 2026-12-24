import Link from "next/link";
import { redirect } from "next/navigation";
import { UserManagement } from "@/app/components/user-management";
import { getCurrentSession } from "@/src/auth/current-session";
import { assignableRoles, hasPermission, manageableTargetRoles } from "@/src/auth/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Utilisateurs — CyberGrab",
  description: "Gérer les comptes, rôles et accès du commerce.",
};

export default async function UsersPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "users.read")) redirect("/espace");

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
        <Link className="button button--secondary" href="/espace/compte">Mon compte</Link>
      </header>
      <section className="workspace-card workspace-card--intro">
        <p className="eyebrow">Administration du commerce</p>
        <h1>Utilisateurs et permissions</h1>
        <p className="workspace-card__welcome">Gérez les accès de {session.commerce.name}. Les changements de rôle et la désactivation révoquent immédiatement les sessions concernées.</p>
      </section>
      <UserManagement
        assignableRoles={assignableRoles(session.membership.role)}
        manageableTargetRoles={manageableTargetRoles(session.membership.role)}
        currentUserId={session.user.id}
      />
    </main>
  );
}
