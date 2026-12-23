import Link from "next/link";
import type { ReactNode } from "react";

const navigation = [
  { href: "#accueil", label: "Accueil", shortLabel: "Accueil", icon: "⌂" },
  { href: "#modules", label: "Modules", shortLabel: "Modules", icon: "▦" },
  { href: "#secteurs", label: "Secteurs", shortLabel: "Secteurs", icon: "◇" },
  { href: "#approche", label: "Notre approche", shortLabel: "Approche", icon: "◎" },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#contenu">Aller au contenu</a>
      <header className="site-header">
        <div className="site-header__inner">
          <Link className="brand" href="/" aria-label="CyberGrab, accueil">
            Cyber<span>Grab</span>
          </Link>
          <nav className="desktop-nav" aria-label="Navigation principale">
            {navigation.map((item) => (
              <a className="desktop-nav__link" href={item.href} key={item.href}>
                {item.label}
              </a>
            ))}
          </nav>
          <a className="header-action" href="#modules">Explorer la plateforme</a>
        </div>
      </header>
      <main id="contenu" className="app-content" tabIndex={-1}>{children}</main>
      <nav className="mobile-nav" aria-label="Navigation mobile">
        {navigation.map((item) => (
          <a className="mobile-nav__link" href={item.href} key={item.href}>
            <span className="mobile-nav__icon" aria-hidden="true">{item.icon}</span>
            <span>{item.shortLabel}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
