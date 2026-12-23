import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "CyberGrab — Gestion commerciale modulaire",
  description:
    "CyberGrab est une plateforme universelle et modulaire pour piloter les activités de votre commerce.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
