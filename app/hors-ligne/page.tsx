import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-16 text-white">
      <section className="w-full max-w-lg rounded-3xl border border-white/10 bg-slate-900 p-8 text-center shadow-2xl">
        <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-cyan-400/10 text-3xl" aria-hidden="true">
          ↯
        </div>
        <p className="mt-6 text-sm font-semibold uppercase tracking-[0.2em] text-cyan-300">
          Mode hors ligne
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">
          Connexion indisponible
        </h1>
        <p className="mt-4 leading-7 text-slate-300">
          CyberGrab ne peut pas joindre le serveur pour le moment. Les fonctions
          nécessitant une validation en ligne restent indisponibles. Réessaie
          lorsque la connexion sera rétablie.
        </p>
        <Link
          href="/"
          className="mt-8 inline-flex rounded-lg bg-cyan-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-cyan-300"
        >
          Réessayer
        </Link>
      </section>
    </main>
  );
}
