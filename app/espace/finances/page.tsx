import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/src/auth/current-session";
import { hasPermission } from "@/src/auth/permissions";
import { FinanceManagement } from "@/app/components/finance-management";
import { FinanceReports } from "@/app/components/finance-reports";
import { ProfitabilityReport } from "@/app/components/profitability-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Factures fournisseurs et trésorerie — CyberGrab", description: "Factures, paiements, dettes fournisseurs et mouvements de trésorerie." };

export default async function FinancePage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");
  if (!hasPermission(session.membership.role, "finance.read")) redirect("/espace");
  return <main className="workspace-page">
    <header className="workspace-header"><Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
      <div className="workspace-header__actions"><Link className="button button--secondary" href="/espace">Accueil</Link><Link className="button button--secondary" href="/espace/stocks">Stocks et approvisionnements</Link></div>
    </header>
    <section className="workspace-card workspace-card--intro"><p className="eyebrow">Gestion financière</p><h1>Factures fournisseurs et trésorerie</h1>
      <p className="workspace-card__welcome">Suivez les factures liées aux commandes, les règlements partiels ou complets, les dettes restantes et les sorties de trésorerie.</p></section>
    <ProfitabilityReport />
    <FinanceReports canManage={hasPermission(session.membership.role, "finance.manage")} />
    <FinanceManagement canManage={hasPermission(session.membership.role, "finance.manage")} />
  </main>;
}
