import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Projection commune",
  description: "Un salon, un lien, et toutes vos vidéos YouTube à regarder ensemble.",
  applicationName: "Projection commune",
  icons: { icon: "/favicon.svg" },
  referrer: "strict-origin-when-cross-origin",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fr"><body>{children}</body></html>;
}
