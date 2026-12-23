import Link from "next/link";

const sectors = [
  {
    title: "Restaurants et cafés",
    description: "Organisez les commandes, le service et les opérations de votre établissement.",
  },
  {
    title: "Boutiques et magasins",
    description: "Centralisez les produits, les ventes, les clients et les stocks.",
  },
  {
    title: "Supermarchés",
    description: "Préparez une gestion structurée des rayons, des inventaires et des transactions.",
  },
  {
    title: "Pharmacies",
    description: "Adaptez les outils de gestion aux exigences propres à votre activité.",
  },
  {
    title: "Autres commerces",
    description: "Composez une solution qui évolue avec les besoins de votre entreprise.",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Link href="/" className="text-xl font-bold tracking-tight">
          Cyber<span className="text-cyan-400">Grab</span>
        </Link>
        <span className="rounded-full border border-white/15 px-4 py-2 text-sm text-slate-300">
          Plateforme de gestion commerciale
        </span>
      </header>

      <section className="mx-auto grid max-w-6xl gap-12 px-6 pb-20 pt-16 md:grid-cols-[1.2fr_0.8fr] md:items-center md:pt-24">
        <div>
          <p className="mb-5 text-sm font-semibold uppercase tracking-[0.2em] text-cyan-300">
            Une plateforme. Plusieurs métiers.
          </p>
          <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
            Gérez votre commerce avec une solution qui s’adapte à votre activité.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-300">
            CyberGrab est conçu comme un socle modulaire pour réunir les opérations
            essentielles de votre entreprise, puis activer les outils adaptés à
            votre secteur et à votre organisation.
          </p>
          <a
            href="#secteurs"
            className="mt-9 inline-flex rounded-lg bg-cyan-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-cyan-300"
          >
            Découvrir les secteurs
          </a>
        </div>

        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-slate-800 to-slate-900 p-8 shadow-2xl">
          <p className="text-sm font-semibold uppercase tracking-widest text-slate-400">
            Un socle commun
          </p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            {["Produits", "Stocks", "Ventes", "Commandes", "Clients", "Rapports"].map(
              (item) => (
                <div
                  key={item}
                  className="rounded-xl border border-white/10 bg-white/5 px-4 py-5 text-center font-medium text-slate-100"
                >
                  {item}
                </div>
              ),
            )}
          </div>
          <p className="mt-6 text-sm leading-6 text-slate-400">
            Les modules et leurs règles métier seront développés progressivement
            et validés par étapes.
          </p>
        </div>
      </section>

      <section id="secteurs" className="bg-white py-20 text-slate-950">
        <div className="mx-auto max-w-6xl px-6">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-cyan-700">
            Une architecture modulaire
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            Pour différents types de commerces
          </h2>
          <p className="mt-4 max-w-2xl leading-7 text-slate-600">
            Chaque secteur pourra disposer de ses propres parcours et fonctions,
            tout en partageant les services communs de la plateforme.
          </p>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {sectors.map((sector) => (
              <article
                key={sector.title}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-6"
              >
                <h3 className="text-lg font-semibold">{sector.title}</h3>
                <p className="mt-3 leading-7 text-slate-600">
                  {sector.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-bold tracking-tight">
          Pensé pour le terrain
        </h2>
        <div className="mt-8 grid gap-8 md:grid-cols-3">
          <div>
            <h3 className="font-semibold text-cyan-300">Mobile-first</h3>
            <p className="mt-2 leading-7 text-slate-300">
              Une expérience conçue en priorité pour les téléphones, tablettes
              et ordinateurs.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-cyan-300">Progressivement PWA</h3>
            <p className="mt-2 leading-7 text-slate-300">
              L’installation et l’expérience d’application web progressive font
              partie des objectifs du produit.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-cyan-300">Local-first et synchronisation</h3>
            <p className="mt-2 leading-7 text-slate-300">
              Le fonctionnement hors ligne et la synchronisation multi-appareils
              seront conçus et livrés module par module.
            </p>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/10 px-6 py-8 text-center text-sm text-slate-400">
        CyberGrab — Socle initial en cours de développement.
      </footer>
    </main>
  );
}
