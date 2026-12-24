"use client";
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useState } from "react";
import { net } from "@/lib/net";
import { asProblem, Problem } from "@/lib/problem";
import type { Signer } from "@/lib/submit";

const KEY = "sundial.wallet";
interface Saved {
  id: string;
  address: string;
}

interface Wallet {
  address: string | null;
  connect(): Promise<string | null>;
  disconnect(): void;
  sign: Signer;
}

const Ctx = createContext<Wallet | null>(null);
export const useWallet = () => use(Ctx)!;

let started: Promise<typeof import("@creit.tech/stellar-wallets-kit").StellarWalletsKit> | null = null;

/** Loaded on first use, so reading the site never downloads wallet code. */
function kit() {
  started ??= (async () => {
    const [{ StellarWalletsKit, Networks }, ...m] = await Promise.all([
      import("@creit.tech/stellar-wallets-kit"),
      import("@creit.tech/stellar-wallets-kit/modules/varial"),
      import("@creit.tech/stellar-wallets-kit/modules/lobstr"),
      import("@creit.tech/stellar-wallets-kit/modules/xbull"),
      import("@creit.tech/stellar-wallets-kit/modules/albedo"),
      import("@creit.tech/stellar-wallets-kit/modules/rabet"),
      import("@creit.tech/stellar-wallets-kit/modules/hana"),
    ]);
    StellarWalletsKit.init({
      network: net.name === "mainnet" ? Networks.PUBLIC : Networks.TESTNET,
      modules: [
        new m[0].VarialModule(),
        // LOBSTR only signs for mainnet.
        ...(net.name === "mainnet" ? [new m[1].LobstrModule()] : []),
        new m[2].xBullModule(),
        new m[3].AlbedoModule(),
        new m[4].RabetModule(),
        new m[5].HanaModule(),
      ],
    });
    return StellarWalletsKit;
  })();
  started.catch(() => (started = null));
  return started;
}

function load(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  useEffect(() => setSaved(load()), []);

  const connect = useCallback(async () => {
    try {
      const k = await kit();
      const { address } = await k.authModal();
      const next = { id: k.selectedModule.productId, address };
      localStorage.setItem(KEY, JSON.stringify(next));
      setSaved(next);
      return address;
    } catch (e) {
      const p = asProblem(e);
      if (p.code === "rejected") return null;
      throw new Problem("We couldn't connect that wallet.", "Unlock it, then try again.", "wallet");
    }
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(KEY);
    setSaved(null);
    if (started) kit().then((k) => k.disconnect()).catch(() => {});
  }, []);

  const sign = useCallback<Signer>(
    async (xdr) => {
      if (!saved) throw new Problem("Your wallet isn't connected.", "Connect it and try again.", "wallet");
      const k = await kit();
      k.setWallet(saved.id);
      const r = await k.signTransaction(xdr, { networkPassphrase: net.passphrase, address: saved.address });
      return r.signedTxXdr;
    },
    [saved],
  );

  const value = useMemo(
    () => ({ address: saved?.address ?? null, connect, disconnect, sign }),
    [saved, connect, disconnect, sign],
  );
  return <Ctx value={value}>{children}</Ctx>;
}
