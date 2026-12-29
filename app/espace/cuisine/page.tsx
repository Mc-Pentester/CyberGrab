import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { KitchenManagement } from "@/app/components/kitchen-management";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Cuisine — CyberGrab", description: "Préparation et suivi des articles de commande." };

export default async function KitchenPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "kitchen.read")) redirect("/espace");
  return <main className="workspace-page">
    <header className="workspace-header">
      <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
      <nav className="workspace-header__actions" aria-label="Navigation de l’espace">
        <Link className="button button--secondary" href="/espace">Accueil</Link>
        <Link className="button button--secondary" href="/espace/commandes">Commandes</Link>
      </nav>
    </header>
    <section className="workspace-card workspace-card--intro">
      <p className="eyebrow">Restaurant · Étape 4</p>
      <h1>Écran de cuisine</h1>
      <p className="workspace-card__welcome">Suivez chaque article séparément, de sa réception jusqu’au service. Les actions sont mises en attente hors ligne et synchronisées à la reconnexion.</p>
    </section>
    <KitchenManagement commerceId={session.commerce.id} canManage={hasPermission(session.membership.role, "kitchen.manage")} />
  </main>;
}
