import Link from "next/link";
import { redirect } from "next/navigation";
import { InventoryManagement } from "@/app/components/inventory-management";
import { RecipeManagement } from "@/app/components/recipe-management";
import { PurchaseManagement } from "@/app/components/purchase-management";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Gestion des stocks — CyberGrab", description: "Recettes, approvisionnements, pertes et mouvements de stock du commerce." };
export default async function InventoryPage() {
 const session=await getCurrentSession();if(!session)redirect("/connexion");
 if(!hasPermission(session.membership.role,"inventory.read"))redirect("/espace");
 const canAdjust=hasPermission(session.membership.role,"inventory.adjust");
 return <main className="workspace-page">
  <header className="workspace-header"><Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
   <div className="workspace-header__actions"><Link className="button button--secondary" href="/espace">Accueil</Link><Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link></div>
  </header>
  <section className="workspace-card workspace-card--intro"><p className="eyebrow">Gestion commerciale & restauration</p><h1>Gestion des stocks</h1>
   <p className="workspace-card__welcome">Gérez les fiches recettes, les approvisionnements, les pertes et les inventaires. Les ingrédients des recettes sont déduits automatiquement lorsque les commandes sont finalisées et payées.</p></section>
  <RecipeManagement canEdit={canAdjust}/>
  <PurchaseManagement canEdit={canAdjust}/>
  <InventoryManagement commerceId={session.commerce.id} canAdjust={canAdjust} canCount={hasPermission(session.membership.role,"inventory.count")}/>
 </main>;
}
