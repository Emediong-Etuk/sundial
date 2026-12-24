/** Checks every public claim against the network. Needs no wallet and no keys. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { balanceOf, getNextId, listGrants, server } from "../apps/web/lib/contract";
import { callsBy, drawsOn } from "../apps/web/lib/history";
import { EXAMPLE, EXAMPLE_AFTER, horizonSource } from "../apps/web/lib/ledgers";
import { deployed, MAINNET_HORIZON, makeNet } from "../apps/web/lib/net";
import { DAY } from "../apps/web/lib/when";
import { readEvidence, root, WASM } from "./chain";

let failures = 0;
let skipped = 0;
const line = (mark: string, text: string) => console.log(`${mark.padEnd(5)} ${text}`);

/** Runs one check. It passes only by returning a description of what it confirmed. */
async function check(what: string, fn: () => Promise<string>) {
  try {
    line("PASS", `${what}: ${await fn()}`);
  } catch (e) {
    failures++;
    line("FAIL", `${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
const need = (ok: unknown, why: string) => {
  if (!ok) throw new Error(why);
};

const history = horizonSource(MAINNET_HORIZON);
for (const [r, want] of [[EXAMPLE, "33.77"], [EXAMPLE_AFTER, "30.00"]] as const) {
  await check(`Ledgers ${r.start.sequence} to ${r.endLedger}`, async () => {
    const [a, b] = await Promise.all([history.get(r.start.sequence), history.get(r.endLedger)]);
    need(b.sequence - a.sequence === 518_400, "not 518,400 ledgers apart");
    need(a.closedAt === r.start.closedAt && b.closedAt === r.endedAt, "close times differ from the ones we publish");
    const days = ((b.closedAt - a.closedAt) / DAY).toFixed(2);
    need(days === want, `lasted ${days} days, not ${want}`);
    return `518,400 ledgers lasted ${days} days`;
  });
}

const where = deployed.mainnet ? "mainnet" : "testnet";
const net = makeNet(where, deployed[where]?.contractId);

const built = spawnSync("stellar", ["contract", "build", "--quiet"], { cwd: root, encoding: "utf8" });
if (built.error) {
  skipped++;
  line("SKIP", "Local wasm build: the Stellar CLI isn't installed. See the README to run this check.");
} else {
  await check("Local wasm build", async () => {
    need(built.status === 0, built.stderr.trim().split("\n").at(-1) || "build failed");
    const hash = createHash("sha256").update(readFileSync(WASM)).digest("hex");
    need(hash === deployed.wasmHash, `built ${hash}, expected ${deployed.wasmHash}`);
    return hash;
  });
}

const evidence = readEvidence();
// Stellar wipes testnet from time to time. If its newest ledger is older than ours, the record is gone.
const testnetNow = await fetch(makeNet("testnet").horizonUrl, { signal: AbortSignal.timeout(12_000) })
  .then(async (r) => Number((await r.json()).history_latest_ledger))
  .catch(() => NaN);
for (const e of evidence) {
  if (e.network === "testnet" && testnetNow < e.ledger) {
    skipped++;
    line("SKIP", `testnet ${e.hash.slice(0, 12)}… ${e.purpose}: Stellar has reset testnet since`);
    continue;
  }
  await check(`${e.network} ${e.hash.slice(0, 12)}… ${e.purpose}`, async () => {
    const r = await fetch(`${makeNet(e.network).horizonUrl}/transactions/${e.hash}`, { signal: AbortSignal.timeout(12_000) });
    need(r.ok, r.status === 404 ? "not found on the network" : `Horizon answered ${r.status}`);
    const t = await r.json();
    need(t.successful, "it failed on chain");
    need(t.ledger === e.ledger, `it is in ledger ${t.ledger}, not ${e.ledger}`);
    return `in ledger ${t.ledger}`;
  });
}

if (!deployed.mainnet) line("NOTE", "Mainnet: Sundial is not deployed there. Everything below is on the test network");
if (where === "testnet" && testnetNow < deployed.testnet!.ledger) {
  skipped++;
  line("SKIP", "Contract: Stellar has reset testnet since it was deployed");
} else {
  await check("Deployed code", async () => {
    const wasm = await server(net).getContractWasmByContractId(net.contractId);
    const hash = createHash("sha256").update(wasm).digest("hex");
    need(hash === deployed.wasmHash, `on chain ${hash}, expected ${deployed.wasmHash}`);
    return "matches the source build";
  });

  await check(`Approvals on ${where}`, async () => {
    const next = await getNextId(net);
    const ids = Array.from({ length: Number(next) - 1 }, (_, i) => BigInt(i + 1));
    const grants = await listGrants(net, ids);
    need(grants.length === ids.length, `read ${grants.length} of ${ids.length}; the rest are archived on this node`);
    let draws = 0;
    for (const g of grants) {
      const list = await drawsOn(net, g);
      const late = list.find((d) => d.at >= g.endsAt);
      need(!late, `approval ${g.id} has a draw at or after its end date: ${late?.hash}`);
      const taken = list.reduce((s, d) => s + d.amount, 0n);
      // A stopped or swept approval keeps no record of the rest, so only the sum can be checked.
      const closed = g.remaining === 0n && taken < g.amount;
      need(closed ? taken <= g.amount : taken + g.remaining === g.amount, `approval ${g.id}: draws and remainder don't add up`);
      if (closed) {
        const calls = await callsBy(net, g.from, g.createdAt);
        const stopped = calls.some((c) => c.fn === "stop" && c.args[0] === g.id);
        need(stopped || Date.now() / 1000 >= g.endsAt, `approval ${g.id} was emptied with no draw or stop on record`);
      }
      draws += list.length;
    }
    return `${grants.length} read, ${draws} draws, none at or after an end date`;
  });

  for (const code of ["USDC", "XLM"] as const) {
    await check(`Contract's own ${code}`, async () => {
      const held = await balanceOf(net, net.contractId, code);
      // Anyone can send tokens to any address. Sundial itself never routes money through here.
      need(held === 0n, `holds ${held}, which someone must have sent it directly`);
      return "zero";
    });
  }
}

console.log(`\n${failures ? `${failures} failed` : "All checks passed"}${skipped ? `, ${skipped} skipped` : ""}.`);
process.exitCode = failures ? 1 : 0;
