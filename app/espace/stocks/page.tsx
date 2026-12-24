import Link from "next/link";
import { redirect } from "next/navigation";
import { InventoryManagement } from "@/app/components/inventory-management";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Gestion des stocks — CyberGrab", description: "Mouvements et niveaux de stock du commerce." };
export default async function InventoryPage() {
 const session=await getCurrentSession();if(!session)redirect("/connexion");
 if(!hasPermission(session.membership.role,"inventory.read"))redirect("/espace");
 return <main className="workspace-page">
  <header className="workspace-header"><Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
   <div className="workspace-header__actions"><Link className="button button--secondary" href="/espace">Accueil</Link><Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link></div>
  </header>
  <section className="workspace-card workspace-card--intro"><p className="eyebrow">Gestion commerciale</p><h1>Gestion des stocks</h1>
   <p className="workspace-card__welcome">Suivez les quantités et enregistrez les entrées, sorties et ajustements. Les mouvements restent traçables et se synchronisent après reconnexion.</p></section>
  <InventoryManagement commerceId={session.commerce.id} canAdjust={hasPermission(session.membership.role,"inventory.adjust")} canCount={hasPermission(session.membership.role,"inventory.count")}/>
 </main>;
}