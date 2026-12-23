import type { ReactNode } from "react";
import Link from "next/link";

export function PageContainer({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`page-container ${className}`.trim()}>{children}</div>;
}

export function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="section-heading">
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
      <h2>{title}</h2>
      {description ? <p className="section-heading__description">{description}</p> : null}
    </div>
  );
}

export function ActionLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="button button--primary" href={href}>{children}</Link>;
}

export function FeatureCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <article className="feature-card">
      <h3>{title}</h3>
      <div className="feature-card__body">{children}</div>
    </article>
  );
}

export function ModuleTile({ children }: { children: ReactNode }) {
  return <div className="module-tile">{children}</div>;
}
