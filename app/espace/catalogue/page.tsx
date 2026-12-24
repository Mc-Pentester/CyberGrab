import Link from "next/link";
import { redirect } from "next/navigation";
import { ProductCatalogue } from "@/app/components/product-catalogue";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Catalogue — CyberGrab", description: "Catalogue des produits et services du commerce." };

export default async function ProductCataloguePage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "products.read")) redirect("/espace");
  return <main className="workspace-page">
    <header className="workspace-header"><Link className="brand" href="/espace">Cyber<span>Grab</span></Link><div className="workspace-header__actions"><Link className="button button--secondary" href="/espace">Accueil</Link><Link className="button button--secondary" href="/espace/utilisateurs">Utilisateurs</Link></div></header>
    <section className="workspace-card workspace-card--intro"><p className="eyebrow">Gestion commerciale</p><h1>Catalogue produits et services</h1><p className="workspace-card__welcome">Référentiel de {session.commerce.name}. Les modifications sont enregistrées localement puis synchronisées entre les appareils dès que le réseau est disponible.</p></section>
    <ProductCatalogue commerceId={session.commerce.id} canManage={hasPermission(session.membership.role, "products.create") && hasPermission(session.membership.role, "products.update")} canArchive={hasPermission(session.membership.role, "products.archive")} />
  </main>;
}
