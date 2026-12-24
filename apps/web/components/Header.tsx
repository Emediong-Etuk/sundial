"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { net } from "@/lib/net";
import { asProblem } from "@/lib/problem";
import { short } from "./ui";
import { useWallet } from "./Wallet";

export function Header() {
  const path = usePathname();
  const { address, connect, disconnect } = useWallet();
  const [night, setNight] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => setNight(matchMedia("(prefers-color-scheme: dark)").matches), []);
  useEffect(() => {
    if (night !== null) document.documentElement.dataset.theme = night ? "night" : "day";
  }, [night]);
  const nav = (href: string, text: string, cls = "") => (
    <Link href={href} aria-current={path === href ? "page" : undefined} className={`py-2 underline-offset-8 hover:underline aria-[current=page]:underline ${cls}`}>
      {text}
    </Link>
  );
  return (
    <header>
      <a href="#main" className="btn sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-10">Skip to content</a>
      {net.name === "testnet" && <p className="bg-ink px-4 py-1.5 text-center text-sm text-paper">Test network. Nothing here is real money.</p>}
      <div className="page flex flex-wrap items-center gap-x-4 gap-y-1 py-4 sm:gap-x-7">
        <Link href="/" className="mr-auto flex items-center gap-2 font-display text-2xl">
          <svg viewBox="0 0 32 20" className="w-8" aria-hidden>
            <path d="M3 17a13 13 0 0 1 26 0" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M14.5 17h3L26 7.2z" fill="var(--sun)" />
            <path d="M1 17.8h30" stroke="currentColor" strokeWidth="2" />
          </svg>
          Sundial
        </Link>
        {nav("/new", "New approval", "max-sm:hidden")}
        {nav("/proof", "Proof")}
        <button type="button" className="py-2 underline-offset-8 hover:underline" aria-pressed={night ?? false} onClick={() => setNight(!night)}>
          Night
        </button>
        {address ? (
          <button type="button" className="btn btn-line min-h-0! px-3! text-sm" onClick={disconnect} title="Disconnect this wallet">
            <span className="num">{short(address)}</span><span className="sr-only">, disconnect</span><span aria-hidden>×</span>
          </button>
        ) : (
          <button type="button" className="btn btn-line min-h-0! px-3! text-sm" onClick={() => { setError(""); connect().catch((e) => setError(`${asProblem(e).message} ${asProblem(e).fix}`)); }}>
            Connect
          </button>
        )}
      </div>
      <p role="alert" className="page text-right text-sm text-alarm">{error}</p>
    </header>
  );
}
