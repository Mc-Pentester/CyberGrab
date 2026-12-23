import { AppShell } from "./components/app-shell";
import { ActionLink, FeatureCard, ModuleTile, PageContainer, SectionHeading } from "./components/ui";

const modules = ["Produits", "Stocks", "Ventes", "Commandes", "Clients", "Rapports"];
const sectors = [
  { title: "Restaurants et cafés", description: "Organisez les commandes, le service et les opérations de votre établissement." },
  { title: "Boutiques et magasins", description: "Centralisez les produits, les ventes, les clients et les stocks." },
  { title: "Supermarchés", description: "Structurez les rayons, les inventaires et les transactions." },
  { title: "Pharmacies", description: "Adaptez les outils de gestion aux exigences propres à votre activité." },
  { title: "Autres commerces", description: "Composez une solution qui évolue avec les besoins de votre entreprise." },
];

export default function Home() {
  return (
    <AppShell>
      <section className="hero page-container" id="accueil">
        <div>
          <p className="eyebrow">Une plateforme. Plusieurs métiers.</p>
          <h1>Gérez votre commerce avec une solution qui s’adapte à votre activité.</h1>
          <p className="hero__lead">
            CyberGrab réunit les opérations essentielles de votre entreprise dans
            une plateforme modulaire, pensée d’abord pour le terrain et les appareils mobiles.
          </p>
          <ActionLink href="#modules">Découvrir le socle commun</ActionLink>
        </div>
        <aside className="hero-panel" aria-label="Aperçu des modules communs">
          <p className="hero-panel__label">Un socle commun</p>
          <div className="module-grid">
            {modules.map((item) => <ModuleTile key={item}>{item}</ModuleTile>)}
          </div>
          <p className="hero-panel__note">
            Les modules métier seront activés progressivement, avec des parcours adaptés à chaque activité.
          </p>
        </aside>
      </section>

      <section className="section section--light" id="modules">
        <PageContainer>
          <SectionHeading
            eyebrow="Fondations partagées"
            title="Les outils essentiels, réunis au même endroit"
            description="Une expérience cohérente pour les opérations quotidiennes, quel que soit le secteur."
          />
          <div className="card-grid">
            <FeatureCard title="Gestion commerciale">Produits, clients, fournisseurs et documents centralisés.</FeatureCard>
            <FeatureCard title="Opérations quotidiennes">Ventes, commandes, inventaires et suivi des stocks.</FeatureCard>
            <FeatureCard title="Pilotage">Rapports et indicateurs pour suivre l’activité du commerce.</FeatureCard>
          </div>
        </PageContainer>
      </section>

      <section className="section" id="secteurs">
        <PageContainer>
          <SectionHeading
            eyebrow="Architecture modulaire"
            title="Pour différents types de commerces"
            description="Chaque secteur disposera de ses propres parcours et fonctions, tout en partageant les services communs."
          />
          <div className="card-grid">
            {sectors.map((sector) => (
              <FeatureCard key={sector.title} title={sector.title}>{sector.description}</FeatureCard>
            ))}
          </div>
        </PageContainer>
      </section>

      <section className="section section--light" id="approche">
        <PageContainer>
          <SectionHeading eyebrow="Conçu pour le terrain" title="Une interface qui s’adapte à votre façon de travailler" />
          <div className="value-grid">
            <div className="value-item">
              <h3>Mobile-first</h3>
              <p>Navigation tactile et contenus réorganisés pour les téléphones, tablettes et ordinateurs.</p>
            </div>
            <div className="value-item">
              <h3>Progressivement PWA</h3>
              <p>Socle installable et continuité avec la page de secours hors ligne existante.</p>
            </div>
            <div className="value-item">
              <h3>Local-first</h3>
              <p>Les fondations IndexedDB et la file d’attente restent séparées des composants visuels.</p>
            </div>
          </div>
        </PageContainer>
      </section>
      <footer className="site-footer">CyberGrab — Socle d’interface en cours de développement.</footer>
    </AppShell>
  );
}
