import { Asset, Networks } from "@stellar/stellar-sdk";
import deployment from "../../../evidence/deployment.json";

/** Everything that differs between networks, in one place. */
export interface Net {
  name: "mainnet" | "testnet" | "local";
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  explorer: string;
  usdcIssuer: string;
  contractId: string;
}

export const DECIMALS = 7;
export const TOKENS = ["USDC", "XLM"] as const;
export type TokenCode = (typeof TOKENS)[number];

/** Per-grant caps set at deployment, in the smallest unit. */
export const CAPS: Record<TokenCode, bigint> = {
  USDC: 500_000_000n,
  XLM: 4_000_000_000n,
};

export const MAX_SECONDS = 89 * 86_400;

/** The replay always reads mainnet, whichever network the app itself uses. */
export const MAINNET_HORIZON = "https://horizon.stellar.org";

const DEFAULTS = {
  mainnet: {
    passphrase: Networks.PUBLIC,
    rpcUrl: "https://mainnet.sorobanrpc.com",
    horizonUrl: MAINNET_HORIZON,
    explorer: "https://stellar.expert/explorer/public",
    // Circle's published mainnet issuer.
    usdcIssuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  },
  testnet: {
    passphrase: Networks.TESTNET,
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
    // Circle's published testnet issuer.
    usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  },
};

export function makeNet(
  name: "mainnet" | "testnet",
  contractId = "",
  over: { rpcUrl?: string; horizonUrl?: string } = {},
): Net {
  const d = DEFAULTS[name];
  return {
    ...d,
    name,
    contractId,
    rpcUrl: over.rpcUrl || d.rpcUrl,
    horizonUrl: over.horizonUrl || d.horizonUrl,
  };
}

interface Deployment {
  contractId: string;
  hash: string;
  ledger: number;
  time: string;
}

/** Where the contract is deployed, from the evidence folder. Null means not deployed. */
export const deployed: { wasmHash: string; mainnet: Deployment | null; testnet: Deployment | null } = deployment;

const name = process.env.NEXT_PUBLIC_NETWORK === "testnet" ? "testnet" : "mainnet";

/** The network this build of the site talks to. */
export const net: Net = makeNet(
  name,
  process.env.NEXT_PUBLIC_CONTRACT_ID || deployed[name]?.contractId || "",
  {
    rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
    horizonUrl: process.env.NEXT_PUBLIC_HORIZON_URL,
  },
);

/** False until a contract is deployed and configured. The site says so plainly. */
export const isLaunched = (n: Net = net) => n.contractId !== "";

export const asset = (n: Net, code: TokenCode) =>
  code === "XLM" ? Asset.native() : new Asset("USDC", n.usdcIssuer);

/** Token contract addresses are derived from the issuer, never typed in. */
export const tokenId = (n: Net, code: TokenCode) =>
  asset(n, code).contractId(n.passphrase);

export function tokenCode(n: Net, id: string): TokenCode | null {
  return TOKENS.find((c) => tokenId(n, c) === id) ?? null;
}

export const txUrl = (n: Net, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: Net, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: Net, id: string) => `${n.explorer}/account/${id}`;
