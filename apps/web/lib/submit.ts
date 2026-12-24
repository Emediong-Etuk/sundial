import { rpc, scValToNative, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { server } from "./contract";
import type { Net } from "./net";
import { asProblem, Problem } from "./problem";

/** Signs a transaction's XDR and returns the signed XDR. */
export type Signer = (xdr: string) => Promise<string>;

/** Pays the fee and submits. Throws a Problem whose code says why it would not. */
export type Sponsor = (signedXdr: string) => Promise<string>;

/** Refusals that mean "we can't pay for this one", not "this can't go through". */
const PAY_YOURSELF = new Set(["sponsor_off", "sponsor_empty", "sponsor_limit", "sponsor_unsupported"]);

export const httpSponsor: Sponsor = async (xdr) => {
  const r = await fetch("/api/sponsor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ xdr }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.ok && body.hash) return body.hash;
  throw new Problem(
    body.message ?? "We couldn't send that.",
    body.fix ?? "Wait a minute and try again.",
    body.code ?? "sponsor_off",
  );
};

async function send(net: Net, tx: Transaction): Promise<string> {
  const r = await server(net).sendTransaction(tx);
  if (r.status === "ERROR") {
    const why = r.errorResult?.result.type;
    if (why === "txInsufficientBalance" || why === "txInsufficientFee") {
      throw new Problem(
        "You need a little XLM for the network fee.",
        "Add about 1 XLM to this wallet and try again.",
        "fee",
      );
    }
    throw new Problem("The network moved on while you were deciding.", "Try again.", "stale");
  }
  if (r.status === "TRY_AGAIN_LATER") {
    throw new Problem("Stellar is busy.", "Wait a few seconds and try again.", "busy");
  }
  return r.hash;
}

export interface Sent {
  hash: string;
  ledger: number;
  value: unknown;
  sponsored: boolean;
}

/** Signs, submits through the sponsor when it will pay, and waits for the result. */
export async function signAndSend(
  net: Net,
  tx: Transaction,
  sign: Signer,
  sponsor?: Sponsor,
): Promise<Sent> {
  let signed: string;
  try {
    signed = await sign(tx.toXDR());
  } catch (e) {
    throw asProblem(e);
  }
  const back = TransactionBuilder.fromXDR(signed, net.passphrase) as Transaction;
  if (Buffer.from(back.hash()).toString("hex") !== Buffer.from(tx.hash()).toString("hex")) {
    throw new Problem(
      "Your wallet changed the transaction, so we stopped.",
      "Nothing was sent. Check your wallet is on the right network.",
      "mismatch",
    );
  }
  let hash: string;
  let sponsored = false;
  try {
    if (!sponsor) throw new Problem("", "", "sponsor_off");
    hash = await sponsor(signed);
    sponsored = true;
  } catch (e) {
    if (!(e instanceof Problem) || !PAY_YOURSELF.has(e.code)) throw asProblem(e);
    hash = await send(net, back);
  }
  const done = await server(net).pollTransaction(hash, { attempts: 40, sleepStrategy: () => 1_000 });
  if (done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Problem(
      "This is taking longer than usual.",
      "It may still go through. Check this page again in a minute before retrying.",
      "slow",
    );
  }
  if (done.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Problem("The network moved on while you were deciding.", "Try again.", "stale");
  }
  return {
    hash,
    ledger: done.ledger,
    value: done.returnValue ? scValToNative(done.returnValue) : null,
    sponsored,
  };
}

/**
 * Runs `prepare` then `signAndSend`. If the chain changed in between, for example a draw
 * landed or someone else made an approval, it prepares again and asks for one more signature.
 */
export async function runWithRetry(
  net: Net,
  prepare: () => Promise<Transaction>,
  sign: Signer,
  sponsor?: Sponsor,
  onRetry?: () => void,
): Promise<Sent> {
  try {
    return await signAndSend(net, await prepare(), sign, sponsor);
  } catch (e) {
    if (!(e instanceof Problem) || e.code !== "stale") throw e;
    onRetry?.();
    return signAndSend(net, await prepare(), sign, sponsor);
  }
}
