import { Address, FeeBumpTransaction, Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Net } from "./net";

export const SPONSORED = ["grant", "pull", "stop", "sweep"];

export interface Limits {
  /** The most we will pay for one transaction, in stroops. */
  maxFee: bigint;
  /** Everything we will pay in 24 hours, in stroops. */
  dailyFee: bigint;
  /** Sponsored transactions per wallet in 24 hours. */
  perWallet: number;
  /** Requests per IP address in 10 minutes. */
  perIp: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxFee: 10_000_000n,
  dailyFee: 200_000_000n,
  perWallet: 20,
  perIp: 20,
};

export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly fix?: string,
  ) {
    super(message);
  }
}

const invalid = (why: string) => new Refusal("sponsor_invalid", 400, why);

/**
 * Accepts only a signed transaction holding exactly one call to our contract's
 * grant, pull, stop or sweep, authorized by its own source account.
 */
export function validateInner(raw: unknown, net: Net, limits: Limits, now: number): Transaction {
  if (typeof raw !== "string" || raw.length > 16_384) throw invalid("Send one signed transaction.");
  let tx: Transaction | FeeBumpTransaction;
  try {
    tx = TransactionBuilder.fromXDR(raw, net.passphrase);
  } catch {
    throw invalid("That isn't a Stellar transaction.");
  }
  if (tx instanceof FeeBumpTransaction) throw invalid("That transaction already has a fee payer.");
  if (!tx.source.startsWith("G")) throw invalid("Use a plain account as the source.");
  if (tx.operations.length !== 1) throw invalid("Only one operation is allowed.");

  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") {
    throw invalid("Only calls to Sundial are allowed.");
  }
  if (op.source && op.source !== tx.source) throw invalid("The operation has a different source.");
  const call = op.func.value;
  if (!net.contractId || Address.fromScAddress(call.contractAddress).toString() !== net.contractId) {
    throw invalid("That's a different contract.");
  }
  if (!SPONSORED.includes(String(call.functionName))) throw invalid("That call isn't sponsored.");
  if ((op.auth ?? []).some((a) => a.credentials.type !== "sorobanCredentialsSourceAccount")) {
    throw invalid("Only the source account may authorize this.");
  }

  const until = Number(tx.timeBounds?.maxTime ?? 0);
  if (until <= now || until > now + 600) throw invalid("The transaction has to expire within ten minutes.");
  if (BigInt(tx.fee) > limits.maxFee) throw invalid("The fee is too high.");

  // This also rejects a signature made for another network: the hash would differ.
  const hash = tx.hash();
  const signer = Keypair.fromPublicKey(tx.source);
  if (!tx.signatures.some((s) => signer.verify(hash, s.signature))) {
    throw new Refusal("sponsor_unsupported", 422, "The source account's own signature is missing.");
  }
  return tx;
}

/** The contract function a validated transaction calls. */
export function calledFn(tx: Transaction): string {
  const op = tx.operations[0];
  return op.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract"
    ? String(op.func.value.functionName)
    : "";
}

/** The fields of a Horizon transaction record that spending limits need. */
export interface PaidRecord {
  created_at: string;
  fee_account: string;
  fee_charged: string;
  source_account: string;
}

/**
 * Applies the daily limits to what the sponsor account really paid, as recorded on chain.
 * There is no database, and this still holds across server restarts and many instances.
 * `pending` covers transactions this instance sent that Horizon may not list yet.
 */
export function checkBudget(
  records: PaidRecord[],
  sponsor: string,
  wallet: string,
  nextFee: bigint,
  limits: Limits,
  now: number,
  pending: { wallet: string; fee: bigint }[] = [],
) {
  const today = records.filter(
    (r) => r.fee_account === sponsor && Date.parse(r.created_at) / 1000 > now - 86_400,
  );
  const spent =
    today.reduce((sum, r) => sum + BigInt(r.fee_charged), 0n) + pending.reduce((sum, p) => sum + p.fee, 0n);
  if (spent + nextFee > limits.dailyFee) {
    throw new Refusal("sponsor_limit", 429, "We've paid all the fees we can today.");
  }
  const count =
    today.filter((r) => r.source_account === wallet).length + pending.filter((p) => p.wallet === wallet).length;
  if (count >= limits.perWallet) {
    throw new Refusal("sponsor_limit", 429, "We've paid as many fees as we can for this wallet today.");
  }
}

/** A sliding window per key. Best effort: each server instance keeps its own. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowSeconds: number,
  ) {}

  allow(key: string, now: number): boolean {
    if (this.hits.size > 10_000) this.hits.clear();
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowSeconds);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    this.hits.set(key, recent);
    return ok;
  }
}
