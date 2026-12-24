import Link from "next/link";
import {redirect} from "next/navigation";
import {CustomerManagement} from "@/app/components/customer-management";
import {getCurrentSession} from "@/src/auth/current-session";
import {hasPermission} from "@/src/auth/permissions";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const metadata={title:"Clients — CyberGrab",description:"Répertoire clients sécurisé et synchronisé du commerce."};
export default async function CustomersPage(){
 const session=await getCurrentSession();
 if(!session)redirect("/connexion");
 if(!hasPermission(session.membership.role,"customers.read"))redirect("/espace");
 return <main className="workspace-page">
 <header className="workspace-header"><Link className="brand" href="/espace">Cyber<span>Grab</span></Link><div className="workspace-header__actions"><Link className="button button--secondary" href="/espace">Accueil</Link><Link className="button button--secondary" href="/espace/catalogue">Catalogue</Link></div></header>
 <section className="workspace-card workspace-card--intro"><p className="eyebrow">Gestion commerciale</p><h1>Gestion des clients</h1><p className="workspace-card__welcome">Répertoire de {session.commerce.name}. Les fiches sont conservées localement et synchronisées dès le retour du réseau.</p></section>
 <CustomerManagement commerceId={session.commerce.id} canManage={hasPermission(session.membership.role,"customers.create")&&hasPermission(session.membership.role,"customers.update")} canArchive={hasPermission(session.membership.role,"customers.archive")}/>
 </main>;
}
