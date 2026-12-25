import Link from "next/link";
import { notFound } from "next/navigation";
import { DiningQrError, resolveDiningTableQr } from "@/src/dining/table-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Votre table — CyberGrab", robots: { index: false, follow: false } };

export default async function PublicDiningTablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let table: Awaited<ReturnType<typeof resolveDiningTableQr>>;
  try { table = await resolveDiningTableQr(token); }
  catch (error) { if (error instanceof DiningQrError && error.code !== "CONFIGURATION") notFound(); throw error; }
  return (
    <main className="workspace-page">
      <section className="workspace-card workspace-card--intro" aria-labelledby="table-title">
        <p className="eyebrow">Bienvenue chez {table.commerceName}</p>
        <h1 id="table-title">Votre table : {table.tableLabel}</h1>
        <p className="workspace-card__welcome">Espace : {table.areaName}</p>
        <p>Cette table est correctement identifiée. Le menu et la prise de commande par QR code seront activés à l’étape suivante.</p>
        <Link className="button button--secondary" href="/">Accueil CyberGrab</Link>
      </section>
    </main>
  );
}
