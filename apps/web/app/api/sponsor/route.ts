import { Keypair, rpc, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { server } from "@/lib/contract";
import { net } from "@/lib/net";
import { explainFailure } from "@/lib/problem";
import {
  checkBudget,
  DEFAULT_LIMITS,
  type Limits,
  type PaidRecord,
  RateLimiter,
  Refusal,
  calledFn,
  validateInner,
} from "@/lib/sponsor";
import { nowSeconds } from "@/lib/when";

export const runtime = "nodejs";
export const maxDuration = 30;

const limits: Limits = {
  ...DEFAULT_LIMITS,
  maxFee: BigInt(process.env.SPONSOR_MAX_FEE_STROOPS || DEFAULT_LIMITS.maxFee),
  dailyFee: BigInt(process.env.SPONSOR_DAILY_STROOPS || DEFAULT_LIMITS.dailyFee),
};
const perIp = new RateLimiter(limits.perIp, 600);

/** Sent by this instance in the last few minutes. Also stops the same request running twice. */
const sent = new Map<string, { wallet: string; fee: bigint; at: number }>();

/** The sponsor's balance below which we stop paying: its own reserve plus a little room. */
const FLOOR = 20_000_000n;

const refuse = (r: Refusal) => 
  Response.json({ code: r.code, message: r.message, fix: r.fix }, { status: r.status });

async function paidToday(sponsor: string, now: number): Promise<PaidRecord[]> {
  const out: PaidRecord[] = [];
  let cursor = "";
  for (let i = 0; i < 5; i++) {
    const r = await fetch(
      `${net.horizonUrl}/accounts/${sponsor}/transactions?order=desc&limit=200&include_failed=true${cursor && `&cursor=${cursor}`}`,
      { cache: "no-store", signal: AbortSignal.timeout(8_000) },
    );
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    const records = (await r.json())._embedded.records;
    out.push(...records);
    const last = records.at(-1);
    if (records.length < 200 || Date.parse(last.created_at) / 1000 < now - 86_400) return out;
    cursor = last.paging_token;
  }
  // More than 1,000 transactions in a day is far past any limit we set.
  throw new Refusal("sponsor_limit", 429, "We've paid all the fees we can today.");
}

async function sponsorIt(inner: Transaction, payer: Keypair, now: number): Promise<string> {
  const s = server(net);
  const [wallet, funds, records] = await Promise.all([
    s.getAccountEntry(inner.source),
    s.getAccountEntry(payer.publicKey()),
    paidToday(payer.publicKey(), now),
  ]);
  if (BigInt(inner.sequence) !== BigInt(wallet.seqNum.toString()) + 1n) {
    throw new Refusal("stale", 409, "That transaction was already used or is out of date.");
  }
  const sim = await s.simulateTransaction(inner);
  if (rpc.Api.isSimulationError(sim)) {
    const p = explainFailure(sim.error, calledFn(inner));
    throw new Refusal(p.code, 409, p.message, p.fix);
  }
  const bump = TransactionBuilder.buildFeeBumpTransaction(payer, "1000", inner, net.passphrase);
  const fee = BigInt(bump.fee);
  if (fee > limits.maxFee) throw new Refusal("sponsor_limit", 429, "This one costs more than we can cover.");
  if (BigInt(funds.balance.toString()) - fee < FLOOR) {
    throw new Refusal("sponsor_empty", 503, "We've run out of money for fees.");
  }
  checkBudget(records, payer.publicKey(), inner.source, fee, limits, now, [...sent.values()]);

  const key = Buffer.from(inner.hash()).toString("hex");
  if (sent.has(key)) throw new Refusal("stale", 409, "That transaction was already sent.");
  sent.set(key, { wallet: inner.source, fee, at: now });
  bump.sign(payer);
  const r = await s.sendTransaction(bump);
  if (r.status === "ERROR" || r.status === "TRY_AGAIN_LATER") {
    sent.delete(key);
    throw new Refusal("stale", 409, "The network didn't accept that. Try again.");
  }
  return r.hash;
}

export async function POST(req: Request) {
  const now = nowSeconds();
  try {
    const secret = process.env.SPONSOR_SECRET;
    if (!secret || !net.contractId) throw new Refusal("sponsor_off", 503, "We aren't paying fees right now.");
    const origin = req.headers.get("origin");
    if (!origin || new URL(origin).host !== req.headers.get("host")) {
      throw new Refusal("sponsor_invalid", 403, "Use the Sundial site.");
    }
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    if (!perIp.allow(ip, now)) throw new Refusal("sponsor_limit", 429, "Too many requests. Wait ten minutes.");
    for (const [k, v] of sent) if (v.at < now - 300) sent.delete(k);

    const text = await req.text();
    if (text.length > 20_000) throw new Refusal("sponsor_invalid", 413, "That's too large.");
    let body: { xdr?: unknown };
    try {
      body = JSON.parse(text) ?? {};
    } catch {
      throw new Refusal("sponsor_invalid", 400, "Send JSON.");
    }
    const inner = validateInner(body.xdr, net, limits, now);
    return Response.json({ hash: await sponsorIt(inner, Keypair.fromSecret(secret), now) });
  } catch (e) {
    if (e instanceof Refusal) return refuse(e);
    // Never echo the cause: it could name infrastructure. The wallet can still pay for itself.
    console.error("sponsor failed:", e instanceof Error ? e.message : "unknown");
    return refuse(new Refusal("sponsor_off", 503, "We can't pay fees right now."));
  }
}
