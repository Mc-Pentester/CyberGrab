import Link from "next/link";
import { redirect } from "next/navigation";
import { ChangePasswordForm } from "@/app/components/change-password-form";
import { getCurrentSession } from "@/src/auth/current-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Mon compte — CyberGrab",
  description: "Sécurité et mot de passe du compte CyberGrab.",
};

export default async function AccountPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/connexion");

  return (
    <main className="workspace-page">
      <header className="workspace-header">
        <Link className="brand" href="/espace">Cyber<span>Grab</span></Link>
        <Link className="button button--secondary" href="/espace">Retour à l'espace</Link>
      </header>
      <section className="workspace-card">
        <p className="eyebrow">Sécurité du compte</p>
        <h1>Mon compte</h1>
        <p className="workspace-card__welcome">{session.user.displayName} · {session.user.email}</p>
        <h2>Changer le mot de passe</h2>
        <ChangePasswordForm />
      </section>
    </main>
  );
}
