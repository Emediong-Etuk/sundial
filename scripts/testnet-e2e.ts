/**
 * The whole life of an approval on Stellar testnet, with real signatures and real time.
 * Makes throwaway accounts, so it needs no keys. Records each transaction as evidence.
 *
 *   npm run e2e:testnet                                   # contract flows
 *   SPONSOR_URL=http://localhost:3000 npm run e2e:testnet # also the fee sponsor
 */
import assert from "node:assert/strict";
import { Asset, Keypair, Operation, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { formatAmount } from "../apps/web/lib/amount";
import { holdings } from "../apps/web/lib/checks";
import { balanceOf, getGrant, getPoolTotal, type GrantInput, prepareClear, prepareGrant, preparePull, prepareStop, prepareSweep, prepareTrustline, server } from "../apps/web/lib/contract";
import { drawsOn } from "../apps/web/lib/history";
import { deployed, makeNet, type Net } from "../apps/web/lib/net";
import { Problem } from "../apps/web/lib/problem";
import { signAndSend } from "../apps/web/lib/submit";
import { build, createOp, record, send, signerFor, uploadOp } from "./chain";

const net: Net = makeNet("testnet");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (text: string) => console.log(`ok    ${text}`);
const [issuer, payer, spender, stranger] = Array.from({ length: 4 }, () => Keypair.random());
await Promise.all(
  [issuer, payer, spender, stranger].map(async (k) => {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot answered ${r.status}`);
  }),
);

/** Runs a website action signed by `k`, and records it. */
async function act(k: Keypair, purpose: string, tx: ReturnType<typeof prepareGrant>, on = net) {
  const sent = await signAndSend(on, await tx, signerFor(on, k));
  const t = await server(on).getTransaction(sent.hash);
  record(on, purpose, { ...sent, time: new Date(("createdAt" in t ? t.createdAt : 0) * 1000).toISOString() });
  return sent;
}

/** Asserts the site refuses, for the expected reason, before anything is signed. */
async function refused(code: string, what: string, tx: Promise<unknown>) {
  await assert.rejects(tx, (e) => {
    assert.ok(e instanceof Problem, String(e));
    assert.equal(e.code, code, `${what}: ${e.message}`);
    return true;
  });
  step(`${what} (${code})`);
}

// A throwaway "USDC" we can mint. Circle's testnet USDC needs a web faucet.
net.usdcIssuer = issuer.publicKey();
const usdc = new Asset("USDC", issuer.publicKey());
await send(net, issuer, await build(net, issuer.publicKey(), Operation.createStellarAssetContract({ asset: usdc })), "Test setup: create a throwaway USDC");
const up = await send(net, issuer, await build(net, issuer.publicKey(), uploadOp()), "Test setup: upload wasm");
const wasm = Buffer.from(scValToNative(up.value!)).toString("hex");
assert.equal(wasm, deployed.wasmHash);
const made = await send(net, issuer, await build(net, issuer.publicKey(), createOp(net, issuer.publicKey(), wasm)), "Test setup: deploy a test copy");
net.contractId = String(scValToNative(made.value!));
console.log(`Test contract ${net.contractId}`);

await act(payer, "Test setup: payer turns on test USDC", prepareTrustline(net, payer.publicKey()));
await send(net, issuer, await build(net, issuer.publicKey(), Operation.payment({ destination: payer.publicKey(), asset: usdc, amount: "100" })), "Test setup: give the payer 100 test USDC");

const now = () => Math.floor(Date.now() / 1000);
const g = (over: Partial<GrantInput>): GrantInput => ({ from: payer.publicKey(), spender: spender.publicKey(), code: "USDC", amount: 200_000_000n, endsAt: now() + 75, ...over });

const endsAt = now() + 75;
const short = (await act(payer, "Test: grant 20 USDC for 75 seconds", prepareGrant(net, g({ endsAt })))).value as bigint;
const long = (await act(payer, "Test: second grant sharing the allowance", prepareGrant(net, g({ amount: 50_000_000n, endsAt: now() + 89 * 86_400 - 300 })))).value as bigint;
assert.equal(await getPoolTotal(net, payer.publicKey(), "USDC"), 250_000_000n);
step("two grants share one allowance of 25 USDC");

assert.equal((await holdings(net, spender.publicKey(), "USDC"))?.canHold, false);
await refused("trustline", "spender with no USDC trustline is told so", preparePull(net, spender.publicKey(), short, 1n));
await act(spender, "Test: turn on USDC", prepareTrustline(net, spender.publicKey()));
await act(spender, "Test: draw 5 USDC", preparePull(net, spender.publicKey(), short, 50_000_000n));
assert.equal((await getGrant(net, short)).remaining, 150_000_000n);
assert.equal((await holdings(net, spender.publicKey(), "USDC"))?.spendable, 50_000_000n);
step("spender drew 5 USDC, 15 left");

await refused("remaining", "drawing more than is left", preparePull(net, spender.publicKey(), short, 150_000_001n));
await refused("mismatch", "a stranger drawing", preparePull(net, stranger.publicKey(), short, 1n));
await refused("mismatch", "a stranger stopping", prepareStop(net, stranger.publicKey(), short));
await refused("date", "sweeping before the end date", prepareSweep(net, stranger.publicKey(), short));
await refused("cap", "a grant over the cap", prepareGrant(net, g({ amount: 500_000_001n })));

await act(payer, "Test: end a grant early", prepareStop(net, payer.publicKey(), long));
await refused("remaining", "drawing after it was ended", preparePull(net, spender.publicKey(), long, 1n));

const wait = endsAt - now() + 8;
if (wait > 0) await sleep(wait * 1000);
await refused("ended", `drawing after ${new Date(endsAt * 1000).toISOString()}`, preparePull(net, spender.publicKey(), short, 1n));
await act(stranger, "Test: anyone sweeps an ended grant", prepareSweep(net, stranger.publicKey(), short));
assert.equal(await getPoolTotal(net, payer.publicKey(), "USDC"), 0n);
await act(payer, "Test: clear the token permission", prepareClear(net, payer.publicKey(), "USDC"));

const draws = await drawsOn(net, await getGrant(net, short));
assert.deepEqual(draws.map((d) => d.amount), [50_000_000n]);
step("draw history read back from Horizon");
assert.equal(await balanceOf(net, net.contractId, "USDC"), 0n);
step("the contract holds nothing");

if (process.env.SPONSOR_URL) {
  assert.ok(deployed.testnet, "deploy to testnet first");
  const site = makeNet("testnet", deployed.testnet.contractId);
  const url = `${process.env.SPONSOR_URL}/api/sponsor`;
  const post = (xdr: string) =>
    fetch(url, { method: "POST", headers: { origin: process.env.SPONSOR_URL!, "content-type": "application/json" }, body: JSON.stringify({ xdr }) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  const before = (await holdings(site, payer.publicKey(), "XLM"))!.spendable;
  const make = await prepareGrant(site, g({ code: "XLM", amount: 10_000_000n, endsAt: now() + 3600 }));
  let raw = "";
  const sent = await signAndSend(site, make, signerFor(site, payer), async (xdr) => {
    raw = xdr;
    const r = await post(xdr);
    assert.equal(r.status, 200, JSON.stringify(r));
    return r.hash;
  });
  assert.ok(sent.sponsored);
  assert.equal((await holdings(site, payer.publicKey(), "XLM"))!.spendable, before);
  const paid = await (await fetch(`${site.horizonUrl}/transactions/${sent.hash}`)).json();
  record(site, "Fee-bumped grant, paid for by the sponsor", { ...sent, time: paid.created_at });
  step(`sponsor paid ${formatAmount(BigInt(paid.fee_charged))} XLM, payer paid nothing`);

  const again = await post(raw);
  assert.equal(again.status, 409);
  step(`replaying it is refused: ${again.message}`);
  const payment = await build(site, payer.publicKey(), Operation.payment({ destination: stranger.publicKey(), asset: Asset.native(), amount: "1" }));
  payment.sign(payer);
  const odd = await post(payment.toXDR());
  assert.equal(odd.status, 400);
  step(`a payment is refused: ${odd.message}`);
  const wrong = await prepareGrant(net, g({ endsAt: now() + 3600 }));
  wrong.sign(payer);
  const other = await post(wrong.toXDR());
  assert.equal(other.status, 400);
  step(`another contract is refused: ${other.message}`);
  assert.ok(TransactionBuilder.fromXDR(raw, site.passphrase));
}
console.log("\nEvery step passed.");
