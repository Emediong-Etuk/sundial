import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { Header } from "@/components/Header";
import { TourProvider } from "@/components/Tour";
import { net } from "@/lib/net";
import { WalletProvider } from "@/components/Wallet";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Sundial: approvals that end on the date you picked", template: "%s | Sundial" },
  description: "Let someone draw USDC or XLM from your Stellar wallet until a real date. It ends on time at any ledger speed.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5eedf" },
    { media: "(prefers-color-scheme: dark)", color: "#141926" },
  ],
};

export default async function Layout({ children }: { children: ReactNode }) {
  // Reading the request makes every page dynamic, which the per-request script nonce needs.
  await headers();
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <WalletProvider>
          <TourProvider>
            <Header />
            {children}
          </TourProvider>
        </WalletProvider>
        <footer className="mt-10 border-t border-line">
          <div className="page flex flex-wrap justify-between gap-x-8 gap-y-2 py-8 text-sm text-soft">
            <p>Unaudited. Limits are low on purpose: 50 USDC or 400 XLM per approval.{net.name === "testnet" && " Test network only."}</p>
            <a className="link" href="https://github.com/Emediong-Etuk/sundial">Source code</a>
          </div>
        </footer>
      </body>
    </html>
  );
}
