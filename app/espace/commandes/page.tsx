import Link from "next/link";
import { redirect } from "next/navigation";
import { OrderManagement } from "@/app/components/order-management";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Commandes — CyberGrab", description: "Création et suivi des commandes, même hors ligne." };

export default async function OrdersPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "orders.read")) redirect("/espace");
  return <main className="workspace-page">
    <header className="workspace-header">
      <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
      <nav className="workspace-header__actions" aria-label="Navigation de l’espace">
        <Link className="button button--secondary" href="/espace">Tableau de bord</Link>
        <Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link>
        <Link className="button button--secondary" href="/espace/clients">Clients</Link>
      </nav>
    </header>
    <section className="workspace-card workspace-card--intro">
      <p className="eyebrow">Cycle opérationnel</p>
      <h1>Gestion des commandes</h1>
      <p className="workspace-card__welcome">Créez et suivez les commandes. Les brouillons et changements de statut sont enregistrés localement et synchronisés à la reconnexion. Les paiements ne sont jamais confirmés hors ligne.</p>
    </section>
    <OrderManagement commerceId={session.commerce.id} canCreate={hasPermission(session.membership.role, "orders.create")} canUpdate={hasPermission(session.membership.role, "orders.update")} canManage={hasPermission(session.membership.role, "orders.manage")} />
  </main>;
}
