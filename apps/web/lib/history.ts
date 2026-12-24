import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Net } from "./net";

/** A call to our contract, read back from an account's public history on Horizon. */
export interface ChainCall {
  fn: string;
  args: unknown[];
  hash: string;
  at: number;
}

interface HorizonOp {
  type: string;
  transaction_hash: string;
  transaction_successful: boolean;
  created_at: string;
  paging_token: string;
  parameters?: { type: string; value: string }[];
  to?: string;
  from?: string;
}

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export function decodeCall(op: HorizonOp, contractId: string): ChainCall | null {
  if (op.type !== "invoke_host_function" || !op.transaction_successful || !op.parameters?.length) return null;
  try {
    const [target, fn, ...args] = op.parameters.map((p) => xdr.ScVal.fromXdr(p.value, "base64"));
    if (Address.fromScVal(target).toString() !== contractId) return null;
    return {
      fn: String(scValToNative(fn)),
      args: args.map(scValToNative),
      hash: op.transaction_hash,
      at: seconds(op.created_at),
    };
  } catch {
    return null;
  }
}

async function operations(net: Net, account: string, since: number, pages: number): Promise<HorizonOp[]> {
  const out: HorizonOp[] = [];
  let cursor = "";
  for (let i = 0; i < pages; i++) {
    const r = await fetch(
      `${net.horizonUrl}/accounts/${account}/operations?order=desc&limit=200${cursor && `&cursor=${cursor}`}`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (r.status === 404) return out;
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    const records: HorizonOp[] = (await r.json())._embedded.records;
    out.push(...records);
    const last = records.at(-1);
    if (records.length < 200 || !last || seconds(last.created_at) < since) break;
    cursor = last.paging_token;
  }
  return out;
}

export async function callsBy(net: Net, account: string, since: number): Promise<ChainCall[]> {
  const ops = await operations(net, account, since, 10);
  return ops.map((o) => decodeCall(o, net.contractId)).filter((c) => c !== null);
}

export interface Draw {
  amount: bigint;
  hash: string;
  at: number;
}

/** Every draw on one approval, oldest first. Only the spender can draw, so their history has them all. */
export async function drawsOn(net: Net, g: { id: bigint; spender: string; createdAt: number }): Promise<Draw[]> {
  const calls = await callsBy(net, g.spender, g.createdAt);
  return calls
    .filter((c) => c.fn === "pull" && c.args[0] === g.id)
    .map((c) => ({ amount: c.args[1] as bigint, hash: c.hash, at: c.at }))
    .reverse();
}

/** Addresses this wallet has paid or approved recently, used to spot new and look-alike ones. */
export async function recentRecipients(net: Net, account: string): Promise<string[]> {
  const ops = await operations(net, account, 0, 1);
  const seen = new Set<string>();
  for (const o of ops) {
    if (o.to && o.from === account) seen.add(o.to);
    const c = decodeCall(o, net.contractId);
    if (c?.fn === "grant") seen.add(String(c.args[1]));
  }
  seen.delete(account);
  return [...seen];
}

/** Same first and last characters, different middle: how address-poisoning scams look. */
export const looksLike = (a: string, b: string) =>
  a !== b && a.slice(1, 5) === b.slice(1, 5) && a.slice(-4) === b.slice(-4);
