/**
 * Two approvals meant to last the same ten minutes, on a local network with fast ledgers.
 * One counts ledgers at the usual 5 seconds each. The other is a Sundial approval.
 *
 *   docker run --rm -d -p 8000:8000 --name stellar stellar/quickstart --local
 *   npm run experiment
 */
import { writeFileSync } from "node:fs";
import { Asset, Contract, Keypair, nativeToScVal, Networks, Operation, rpc, scValToNative } from "@stellar/stellar-sdk";
import { prepareGrant, preparePull, server } from "../apps/web/lib/contract";
import { type Net } from "../apps/web/lib/net";
import { tokenId } from "../apps/web/lib/tokens";
import { asProblem } from "../apps/web/lib/problem";
import { signAndSend } from "../apps/web/lib/submit";
import { build, createOp, root, send, signerFor, uploadOp } from "./chain";

const base = process.env.LOCAL_STELLAR ?? "http://localhost:8000";
const SECONDS = Number(process.argv[2] ?? 600);
const EVERY = 10;
const deployer = Keypair.random();
const net: Net = {
  name: "local",
  passphrase: Networks.STANDALONE,
  rpcUrl: `${base}/rpc`,
  horizonUrl: base,
  explorer: "",
  usdcIssuer: deployer.publicKey(),
  contractId: "",
};
const s = server(net);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const addr = (a: string) => nativeToScVal(a, { type: "address" });

const payer = Keypair.random();
const plainSpender = Keypair.random();
const sundialSpender = Keypair.random();
for (const k of [deployer, payer, plainSpender, sundialSpender]) {
  const r = await fetch(`${base}/friendbot?addr=${k.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot answered ${r.status}. Is quickstart ready?`);
}

// A fresh local network has no contract for XLM yet. If this one does, carry on.
await build(net, deployer.publicKey(), Operation.createStellarAssetContract({ asset: Asset.native() }))
  .then((tx) => send(net, deployer, tx, "native token"))
  .catch((e) => {
    if (!/exist/i.test(String(e))) throw e;
  });
const up = await send(net, deployer, await build(net, deployer.publicKey(), uploadOp()), "wasm");
const hash = Buffer.from(scValToNative(up.value!)).toString("hex");
const made = await send(net, deployer, await build(net, deployer.publicKey(), createOp(net, deployer.publicKey(), hash)), "deploy");
net.contractId = String(scValToNative(made.value!));

/** A ledger's number and close time, read together. */
async function clock() {
  const l = await s.getLatestLedger();
  return { ledger: l.sequence, time: Number(l.closeTime) };
}

const token = new Contract(tokenId(net, "XLM"));
const start = await clock();
const plainEnds = start.ledger + SECONDS / 5;
await send(
  net,
  payer,
  await build(net, payer.publicKey(), token.call("approve", addr(payer.publicKey()), addr(plainSpender.publicKey()), nativeToScVal(1_000_000n, { type: "i128" }), nativeToScVal(plainEnds, { type: "u32" }))),
  "plain approval",
);
const endsAt = start.time + SECONDS;
const granted = await signAndSend(
  net,
  await prepareGrant(net, { from: payer.publicKey(), spender: sundialSpender.publicKey(), code: "XLM", amount: 1_000_000n, endsAt }),
  signerFor(net, payer),
);
const id = granted.value as bigint;
console.log(`Both promise ${SECONDS} s. Plain approval ends at ledger ${plainEnds}. Sundial ends at ${new Date(endsAt * 1000).toISOString()}.`);

interface Try { kind: "plain" | "sundial"; second: number; ledger: number; time: string; ok: boolean; detail: string }
const log: Try[] = [];

/** Sends a real draw. A refusal comes from simulating against the same live ledger. */
async function attempt(kind: Try["kind"]) {
  let ok = true;
  let detail: string;
  let at: { ledger: number; time: number };
  try {
    if (kind === "plain") {
      const me = plainSpender.publicKey();
      const tx = await build(net, me, token.call("transfer_from", addr(me), addr(payer.publicKey()), addr(me), nativeToScVal(1n, { type: "i128" })));
      const r = await send(net, plainSpender, tx, "plain draw");
      detail = r.hash;
      at = { ledger: r.ledger, time: Date.parse(r.time) / 1000 };
    } else {
      const r = await signAndSend(net, await preparePull(net, sundialSpender.publicKey(), id, 1n), signerFor(net, sundialSpender));
      detail = r.hash;
      const t = await s.getTransaction(r.hash);
      if (t.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("lost");
      at = { ledger: r.ledger, time: t.createdAt };
    }
  } catch (e) {
    ok = false;
    at = await clock();
    const text = e instanceof Error ? e.message : String(e);
    detail = kind === "sundial" ? asProblem(e).message : /allowance/i.test(text) ? "not enough allowance to spend" : text.split("\n")[0].slice(0, 160);
  }
  log.push({ kind, second: at.time - start.time, ledger: at.ledger, time: new Date(at.time * 1000).toISOString(), ok, detail });
}

const began = Date.now();
for (let i = 0; i * EVERY <= SECONDS + 2 * EVERY; i++) {
  const wait = began + i * EVERY * 1000 - Date.now();
  if (wait > 0) await sleep(wait);
  await Promise.all([attempt("plain"), attempt("sundial")]);
  const [a, b] = log.slice(-2).sort((x) => (x.kind === "plain" ? -1 : 1));
  console.log(`${String(a.second).padStart(4)} s  ledger ${a.ledger}  plain ${a.ok ? "ok" : "REFUSED"}  sundial ${b.ok ? "ok" : "REFUSED"}`);
}

const end = await clock();
const last = (k: Try["kind"]) => Math.max(...log.filter((t) => t.kind === k && t.ok).map((t) => t.second));
const result = {
  network: "local (stellar/quickstart --local)",
  ranAt: new Date(start.time * 1000).toISOString(),
  promisedSeconds: SECONDS,
  secondsPerLedger: Number(((end.time - start.time) / (end.ledger - start.ledger)).toFixed(3)),
  plain: { liveUntilLedger: plainEnds, lastSuccessSecond: last("plain") },
  sundial: { endsAt: new Date(endsAt * 1000).toISOString(), lastSuccessSecond: last("sundial") },
  attempts: log.sort((a, b) => a.second - b.second),
};
if (SECONDS === 600) writeFileSync(new URL("evidence/speed-experiment.json", root), `${JSON.stringify(result, null, 2)}\n`);
console.log({ ...result, attempts: log.length });
const late = log.find((t) => t.kind === "sundial" && t.ok && t.second >= SECONDS);
if (late) throw new Error("A Sundial draw went through at or after its end date");
