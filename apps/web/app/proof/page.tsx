import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Experiment, type ExperimentLog } from "@/components/Experiment";
import { LedgerLink } from "@/components/Replay";
import { Usage } from "@/components/Usage";
import { averageClose, EXAMPLE, EXAMPLE_AFTER } from "@/lib/ledgers";
import { contractUrl, deployed, isLaunched, makeNet, net, txUrl } from "@/lib/net";
import { tokenId } from "@/lib/tokens";
import { DAY, formatDate, formatTime } from "@/lib/when";
import speed from "../../../../evidence/speed-experiment.json";
import team from "../../../../evidence/team.json";
import tests from "../../../../evidence/tests.json";
import transactions from "../../../../evidence/transactions.json";
import recorded from "../../../../evidence/videos.json";

export const metadata: Metadata = { title: "Proof" };

const REPO = "https://github.com/Emediong-Etuk/sundial";
/** Add the .mp4 and .vtt to public/videos, then switch it on in evidence/videos.json. */
const VIDEOS = [
  { file: "pitch", name: "Sundial in 75 seconds" },
  { file: "walkthrough", name: "How it works, in under 3 minutes" },
] as const;
const LIMITS = [
  ...(net.name === "testnet" ? ["Sundial runs on Stellar's test network, so no real money has moved through it. It isn't on mainnet yet. The ledger times above are real mainnet history."] : []),
  "Nobody has audited this contract. Limits are low on purpose: 50 USDC or 400 XLM per approval.",
  "At today's 5.0 seconds a ledger, normal approvals are on time too. Sundial protects against the next change.",
  "The longest approval is 89 days. That full length holds only while ledgers average 2.5 seconds or slower.",
  "Dates are exact to one ledger, because the network's clock moves once per ledger.",
  "A payer can empty their wallet, so an approval is not a guarantee of payment.",
  "Only approvals made through Sundial are protected.",
  "We pay network fees only while our fee wallet has funds. After that, you pay your own.",
];

interface Tx { network: string; hash: string; ledger: number; purpose: string; time: string }

export default function Proof() {
  const log = speed as ExperimentLog | null;
  const live = (transactions as Tx[]).filter((t) => t.network === "mainnet");
  const trial = (transactions as Tx[]).filter((t) => t.network !== "mainnet");
  return (
    <main id="main" className="page pt-8 pb-16">
      <h1>Check it yourself.</h1>
      <p className="mt-4 max-w-prose text-lg text-soft">
        One command rechecks all of this against the network, with no wallet and no keys: <code className="whitespace-nowrap text-ink">npm run verify</code>
      </p>

      <Part title="The same number, two lengths">
        <p className="max-w-prose">A &quot;30-day&quot; approval is stored as 518,400 ledgers. These are two stretches of exactly that many on Stellar mainnet.</p>
        <div className="mt-5 overflow-x-auto" tabIndex={0} role="region" aria-label="Ledger windows">
          <table className="num w-full min-w-[36rem] text-left">
            <thead><tr className="text-sm text-soft"><th className="py-2 pr-4 font-normal">Ledgers</th><th className="pr-4 font-normal">Started</th><th className="pr-4 font-normal">Ended</th><th className="pr-4 font-normal">Per ledger</th><th className="font-normal">Really lasted</th></tr></thead>
            <tbody>
              {[EXAMPLE, EXAMPLE_AFTER].map((r) => (
                <tr key={r.endLedger} className="border-t border-line">
                  <td className="py-3 pr-4"><LedgerLink n={r.start.sequence} /> to <LedgerLink n={r.endLedger} /></td>
                  <td className="pr-4">{formatDate(r.start.closedAt)}, {formatTime(r.start.closedAt)}</td>
                  <td className="pr-4">{formatDate(r.endedAt)}, {formatTime(r.endedAt)}</td>
                  <td className="pr-4">{averageClose(r.start, { sequence: r.endLedger, closedAt: r.endedAt }).toFixed(2)} s</td>
                  <td className="font-display text-2xl whitespace-nowrap">{((r.endedAt - r.start.closedAt) / DAY).toFixed(2)} days</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-soft">Times are UTC.</p>
      </Part>

      <Part title="The contract" tour="contract">
        {isLaunched() ? (
          <>
            <Fact name={net.name === "mainnet" ? "Mainnet contract" : "Testnet contract"}><a className="link break-all" href={contractUrl(net, net.contractId)}>{net.contractId}</a></Fact>
            <Usage team={team.addresses} />
          </>
        ) : (
          <p className="text-lg font-semibold">Not on this network yet. The address will appear here once it is.</p>
        )}
        <Fact name="Code fingerprint (wasm hash)"><span className="break-all">{deployed.wasmHash}</span></Fact>
        <Fact name="Source"><a className="link" href={`${REPO}/blob/main/contracts/sundial/src/lib.rs`}>contracts/sundial/src/lib.rs</a></Fact>
        <Fact name="Rebuild it"><code>stellar contract build</code> with Stellar CLI 30.0.1 prints the same fingerprint.</Fact>
        <Fact name="USDC issuer (Circle)"><span className="break-all">{net.usdcIssuer}</span></Fact>
        <Fact name="USDC token contract"><span className="break-all">{tokenId(net, "USDC")}</span></Fact>
      </Part>

      <Part title="The speed experiment" tour="experiment">
        {log ? (
          <>
            <p className="max-w-prose">
              Both approvals promised ten minutes on a <strong>local test network</strong> closing a ledger every {log.secondsPerLedger.toFixed(1)} seconds. We tried to draw from each every ten seconds.
            </p>
            <Experiment log={log} />
            <p className="mt-3 text-sm"><a className="link" href={`${REPO}/blob/main/evidence/speed-experiment.json`}>Raw log</a></p>
          </>
        ) : (
          <p className="text-lg font-semibold">Not run yet. The chart and raw log will appear here.</p>
        )}
      </Part>

      <Part title="Transactions">
        {live.length === 0 ? <p className="text-lg">Sundial runs on the test network. It has made no mainnet transactions.</p> : <Sent rows={live} />}
        <details className="mt-4 border-t border-line pt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">{trial.length} test network transactions, all made by us</summary>
          <Sent rows={trial} />
        </details>
      </Part>

      <Part title="Tests">
        <ul className="divide-y divide-line">
          {tests.map((t) => (
            <li key={t.name} className="flex flex-wrap items-baseline justify-between gap-x-6 py-2.5">
              <span>{t.name}<code className="block text-sm text-soft">{t.command}</code></span>
              <span className="num font-semibold">{t.passed} passed, {t.failed} failed</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm"><a className="link" href={`${REPO}/blob/main/TEST_REPORT.md`}>Full test report</a>, including what we haven&apos;t tested.</p>
      </Part>

      <Part title="What Sundial can't do">
        <ul className="max-w-prose list-disc space-y-2 pl-5 marker:text-sun">{LIMITS.map((l) => <li key={l}>{l}</li>)}</ul>
      </Part>

      <Part title="Videos" tour="videos">
        <div className="grid gap-8 md:grid-cols-2">
          {VIDEOS.map((v) => (
            <div key={v.file}>
              <h3>{v.name}</h3>
              {recorded[v.file] ? (
                <video controls preload="metadata" className="mt-2 aspect-video w-full rounded-md bg-ink" src={`/videos/${v.file}.mp4`}>
                  <track kind="captions" srcLang="en" label="English" src={`/videos/${v.file}.vtt`} default />
                </video>
              ) : (
                <p className="mt-1 text-soft">Not recorded yet.</p>
              )}
            </div>
          ))}
        </div>
      </Part>
    </main>
  );
}

function Part({ title, tour, children }: { title: string; tour?: string; children: ReactNode }) {
  return (
    <section className="mt-14 border-t border-line pt-8">
      <h2 className="mb-5">{title}</h2>
      <div data-tour={tour}>{children}</div>
    </section>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="num mt-4 grid gap-x-6 md:grid-cols-[14rem_1fr]">
    <span className="text-soft">{name}</span>
    <span>{children}</span>
  </div>
);

function Sent({ rows }: { rows: Tx[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((t) => (
        <li key={t.hash} className="flex flex-wrap items-baseline justify-between gap-x-6 py-2.5">
          <span><strong>{t.purpose}</strong> <span className="text-soft">on {t.network}, ledger {t.ledger}</span></span>
          <a className="link num" href={txUrl(makeNet(t.network as "mainnet" | "testnet"), t.hash)}>{t.hash.slice(0, 10)}…{t.hash.slice(-6)}</a>
        </li>
      ))}
    </ul>
  );
}
