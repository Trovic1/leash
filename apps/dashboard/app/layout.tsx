import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/Providers";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://leash-blond.vercel.app"),
  openGraph: { type: "website", siteName: "Leash", url: "/" },
  twitter: { card: "summary_large_image" },
  title: "Leash: give your AI a wallet, keep the leash",
  description:
    "A Stellar smart wallet for AI agents. Caps, approved payees, held payments you approve, and a tripwire that freezes it.",
};

export const viewport: Viewport = { themeColor: "#f2f4f7" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
