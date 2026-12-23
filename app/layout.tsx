import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PwaRegister } from "./components/pwa-register";
import "./globals.css";

export const metadata: Metadata = {
  title: "CyberGrab — Gestion commerciale modulaire",
  description:
    "CyberGrab est une plateforme universelle et modulaire pour piloter les activités de votre commerce.",
  applicationName: "CyberGrab",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "CyberGrab",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="fr">
      <body>
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
