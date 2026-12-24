/** Shared by the scripts that send transactions. Uses the website's own client code. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { maxLiveUntil, server } from "../apps/web/lib/contract";
import { CAPS, type Net } from "../apps/web/lib/net";
import { tokenId } from "../apps/web/lib/tokens";
import type { Signer } from "../apps/web/lib/submit";

export const root = new URL("../", import.meta.url);
export const WASM = new URL("target/wasm32v1-none/release/sundial.wasm", root);

export const signerFor =
  (net: Net, k: Keypair): Signer =>
  async (envelope) => {
    const tx = TransactionBuilder.fromXDR(envelope, net.passphrase);
    tx.sign(k);
    return tx.toXDR();
  };

export async function build(net: Net, from: string, op: xdr.Operation): Promise<Transaction> {
  const s = server(net);
  const tx = new TransactionBuilder(await s.getAccount(from), { fee: "10000", networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(180)
    .build();
  return op.body.type === "invokeHostFunction" ? s.prepareTransaction(tx) : tx;
}

/**
 * Pays for the contract and its code to stay stored for as long as the network allows.
 * Every grant tops this up, so without it the first payer after a deploy would cover months at once.
 */
export async function buildKeepAlive(net: Net, from: string, contractId: string, wasmHash: string): Promise<Transaction> {
  const s = server(net);
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") }));
  const data = new SorobanDataBuilder().setReadOnly([new Contract(contractId).getFootprint(), code]).build();
  const extendTo = (await maxLiveUntil(net)) - (await s.getLatestLedger()).sequence;
  const tx = new TransactionBuilder(await s.getAccount(from), { fee: "10000", networkPassphrase: net.passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(data)
    .setTimeout(180)
    .build();
  return s.prepareTransaction(tx);
}

/** Sends, waits, and logs the transaction. A purpose is required so nothing goes unrecorded. */
export async function send(net: Net, k: Keypair, tx: Transaction, purpose: string) {
  tx.sign(k);
  const s = server(net);
  const r = await s.sendTransaction(tx);
  if (r.status !== "PENDING") throw new Error(`not accepted: ${r.status} ${r.errorResult?.result.type ?? ""}`);
  const done = await s.pollTransaction(r.hash, { attempts: 60, sleepStrategy: () => 500 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${r.hash} ended as ${done.status}`);
  const sent = { hash: r.hash, ledger: done.ledger, time: new Date(done.createdAt * 1000).toISOString(), value: done.returnValue };
  record(net, purpose, sent);
  return sent;
}

export const xlm = (stroops: string | bigint) => `${(Number(stroops) / 1e7).toFixed(7)} XLM`;

export const uploadOp = () => {
  if (!existsSync(WASM)) throw new Error("Build the contract first: stellar contract build");
  return Operation.uploadContractWasm({ wasm: readFileSync(WASM) });
};

export const createOp = (net: Net, from: string, wasmHash: string) =>
  Operation.createCustomContract({
    address: Address.fromString(from),
    wasmHash: Buffer.from(wasmHash, "hex"),
    constructorArgs: [
      nativeToScVal(tokenId(net, "USDC"), { type: "address" }),
      nativeToScVal(CAPS.USDC, { type: "i128" }),
      nativeToScVal(tokenId(net, "XLM"), { type: "address" }),
      nativeToScVal(CAPS.XLM, { type: "i128" }),
    ],
  });

export interface Evidence {
  network: "mainnet" | "testnet";
  hash: string;
  ledger: number;
  purpose: string;
  time: string;
}

const LOG = new URL("evidence/transactions.json", root);
export const readEvidence = (): Evidence[] => JSON.parse(readFileSync(LOG, "utf8"));

/** Written the moment a transaction confirms. Keep entries from runs that stop early: they happened too. */
export function record(net: Net, purpose: string, t: { hash: string; ledger: number; time: string }) {
  if (net.name === "local") return;
  const all = readEvidence();
  all.push({ network: net.name, hash: t.hash, ledger: t.ledger, purpose, time: t.time });
  writeFileSync(LOG, `${JSON.stringify(all, null, 2)}\n`);
  console.log(`  ${purpose}: ${t.hash} (ledger ${t.ledger})`);
}
