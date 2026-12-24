"use client";
import { useCallback, useEffect, useState } from "react";
import { formatAmount, parseAmount } from "@/lib/amount";
import type { Grant } from "@/lib/contract";
import type { Draw } from "@/lib/history";
import { averageClose, horizonSource, type Ledger, ledgerAt, type Replay, settle } from "@/lib/ledgers";
import { accountUrl, isLaunched, net, txUrl } from "@/lib/net";
import { asProblem, Problem } from "@/lib/problem";
import type { runWithRetry } from "@/lib/submit";
import { DAY, formatMoment, formatShort, formatSpan, formatTime, localZone, nowSeconds } from "@/lib/when";
import { Dial } from "./Dial";
import { ProblemNote, short } from "./ui";
import { useWallet } from "./Wallet";

/** The Stellar SDK is large. Reading an approval doesn't need it here, only acting on one does. */
const sdk = () => import("@/lib/approval");
type Sdk = Awaited<ReturnType<typeof sdk>>;

export interface Reading { grant: Grant; draws: Draw[] }

/** What a plain day-count approval made at the same moment would have done. */
interface Compare {
  plain: Replay;
  /** Average close over this approval's life so far, or its whole life once ended. */
  speed: number;
}

export function Approval({ id, reading, at }: { id: string; reading: Reading | null; at: number }) {
  const wallet = useWallet();
  const [g, setG] = useState<Grant | null>(reading?.grant ?? null);
  const [draws, setDraws] = useState<Draw[] | null>(reading?.draws ?? null);
  const [stoppedAt, setStoppedAt] = useState<number | null>(null);
  const [compare, setCompare] = useState<Compare | null | "failed">(null);
  const [failed, setFailed] = useState<Problem | null>(null);
  const [zone, setZone] = useState("UTC");
  const [now, setNow] = useState(at);

  const load = useCallback(async (known?: Reading | null) => {
    try {
      if (!isLaunched()) throw new Problem("Sundial isn't live on mainnet yet.", "Come back once it is.", "off");
      const grant = known?.grant ?? (await (await sdk()).getGrant(net, BigInt(id)));
      setG(grant);
      setFailed(null);
      const list = known?.draws ?? (await (await sdk()).drawsOn(net, grant).catch(() => null));
      setDraws(list);
      const taken = list?.reduce((s, d) => s + d.amount, 0n);
      if (grant.remaining === 0n && taken !== undefined && taken < grant.amount) {
        const calls = await (await sdk()).callsBy(net, grant.from, grant.createdAt).catch(() => []);
        setStoppedAt(calls.find((c) => c.fn === "stop" && c.args[0] === grant.id)?.at ?? null);
      }
    } catch (e) {
      setFailed(asProblem(e));
    }
  }, [id]);

  useEffect(() => {
    setZone(localZone());
    setNow(nowSeconds());
    const t = setInterval(() => setNow(nowSeconds()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => void load(reading), [load, reading]);

  const ended = g !== null && now >= g.endsAt;
  useEffect(() => {
    if (!g) return;
    let gone = false;
    (async () => {
      const src = horizonSource(net.horizonUrl);
      const { latest, oldest } = await src.range();
      const start: Ledger = { sequence: g.createdLedger, closedAt: g.createdAt };
      const last = await ledgerAt(src, g.endsAt, { oldest, latest });
      const plain = await settle(src, start, (g.endsAt - g.createdAt) / DAY, latest);
      if (!gone && last.sequence > start.sequence) setCompare({ plain, speed: averageClose(start, last) });
    })().catch(() => !gone && setCompare("failed"));
    return () => {
      gone = true;
    };
  }, [g, ended]);

  if (failed && !g) {
    return (
      <ProblemNote problem={failed}>
        {failed.code !== "off" && <button type="button" className="btn btn-line mt-4" onClick={() => void load()}>Try again</button>}
      </ProblemNote>
    );
  }
  if (!g) return <p role="status" className="py-24 text-center text-soft">Reading this approval from Stellar…</p>;

  const code = g.code ?? "tokens";
  const life = g.endsAt - g.createdAt;
  const scale = life * 1.14;
  const taken = draws?.reduce((s, d) => s + d.amount, 0n);
  const closed = g.remaining === 0n && taken !== undefined && taken < g.amount;
  const used = g.remaining === 0n && !closed;
  const state = closed && !ended ? "Ended early" : ended ? "Ended on time" : used ? "All taken" : `${formatSpan(g.endsAt - now)} left`;
  const isPayer = wallet.address === g.from;
  const isSpender = wallet.address === g.spender;

  return (
    <div className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[7fr_5fr]">
      <div data-tour="approval">
        <Dial
          promised={life / scale}
          shade={(Math.min(now, g.endsAt) - g.createdAt) / scale}
          ticks={Math.max(8, Math.round(scale / DAY))}
          marks={draws?.map((d) => (d.at - g.createdAt) / scale)}
          labels={{ promised: formatShort(g.endsAt, zone), shade: "Now", together: ended ? "Ended" : formatShort(g.endsAt, zone) }}
          description={`${state}. Ends ${formatMoment(g.endsAt)}. ${draws?.length ?? 0} draws so far.`}
        />
        <p className="num mt-3 text-center font-display text-4xl sm:text-5xl" data-testid="state">{state}</p>
        <p className="mt-2 text-center">
          {ended ? "Draws stopped at " : "Ends "}{formatMoment(g.endsAt, zone, ended)}
          {zone !== "UTC" && <span className="block text-sm text-soft">{formatMoment(g.endsAt, "UTC", ended)}</span>}
          {closed && stoppedAt && <span className="block">The payer ended it on {formatMoment(stoppedAt, zone)}.</span>}
        </p>
      </div>

      <div className="space-y-8">
        <div>
          <p className="num font-display text-4xl" data-testid="left">{formatAmount(g.remaining)} {code} left</p>
          <p className="mt-2 text-lg">
            <Who a={g.spender} you={isSpender} /> can take up to {formatAmount(g.amount)} {code} from <Who a={g.from} you={isPayer} />.
          </p>
        </div>
        <Actions g={g} ended={ended} isPayer={isPayer} isSpender={isSpender} reload={load} />
        <div>
          <h2 className="text-xl!">Draws</h2>
          {draws === null ? (
            <p className="mt-2 text-soft">We can&apos;t read the draw history right now. The amount left is still correct.</p>
          ) : draws.length === 0 ? (
            <p className="mt-2 text-soft">Nothing taken{ended || closed ? "." : " yet."}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {draws.map((d) => (
                <li key={d.hash} className="num flex flex-wrap justify-between gap-x-4 py-2.5">
                  <span className="font-semibold">{formatAmount(d.amount)} {code}</span>
                  <a className="link" href={txUrl(net, d.hash)} target="_blank" rel="noreferrer">{formatShort(d.at, zone)}, {formatTime(d.at, zone, true)}</a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Comparison c={compare} ended={ended} zone={zone} />
        <p className="border-t border-line pt-5 text-sm text-soft">
          This is an approval, not a reservation. If the payer&apos;s wallet is empty, nothing can be drawn. Unaudited. Limits are low on purpose.
        </p>
      </div>
    </div>
  );
}

function Who({ a, you }: { a: string; you: boolean }) {
  return (
    <a className="link num" href={accountUrl(net, a)} target="_blank" rel="noreferrer" title={a}>
      {short(a)}{you && " (you)"}
    </a>
  );
}

function Comparison({ c, ended, zone }: { c: Compare | null | "failed"; ended: boolean; zone: string }) {
  if (!c || c === "failed") {
    return (
      <div className="min-h-28">
        <h2 className="text-xl!">A normal approval</h2>
        <p className="mt-2 text-soft">{c ? "We can't read Stellar's ledger times right now." : "Working out when one would have ended…"}</p>
      </div>
    );
  }
  const drift = c.plain.endedAt - c.plain.promisedAt;
  return (
    <div className="min-h-28">
      <h2 className="text-xl!">A normal approval</h2>
      <p className="mt-2">
        {c.plain.settled ? "It would have ended on " : "It would be on course to end on "}
        <strong className="num">{formatMoment(c.plain.endedAt, zone, true)}</strong>
        {drift === 0 ? ", exactly on time." : `, ${formatSpan(drift)} ${drift > 0 ? "late" : "early"}.`}
      </p>
      <p className="mt-1 text-sm text-soft">Ledgers {ended ? "averaged" : "are averaging"} {c.speed.toFixed(3)} seconds over this approval&apos;s life.</p>
    </div>
  );
}

function Actions({ g, ended, isPayer, isSpender, reload }: { g: Grant; ended: boolean; isPayer: boolean; isSpender: boolean; reload(): Promise<void> }) {
  const wallet = useWallet();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState("");
  const [again, setAgain] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [said, setSaid] = useState<{ text: string; hash: string } | null>(null);
  const [needsUsdc, setNeedsUsdc] = useState(false);
  const [clearable, setClearable] = useState(false);

  // Fetch it as soon as there's a wallet, so signing doesn't wait on a download.
  useEffect(() => {
    if (wallet.address) void sdk().catch(() => {});
  }, [wallet.address]);

  const refresh = useCallback(async () => {
    if (isSpender && g.code === "USDC") {
      const h = await (await sdk()).holdings(net, g.spender, "USDC").catch(() => undefined);
      setNeedsUsdc(h !== undefined && !h?.canHold);
    }
    if (isPayer && g.code) {
      const m = await sdk();
      // Clearing would break any other approval still drawing on the same permission.
      const [open, allowed] = await Promise.all([m.getPoolTotal(net, g.from, g.code), m.getAllowance(net, g.from, g.code)]).catch(() => [1n, 0n]);
      setClearable(open === 0n && allowed > 0n);
    }
  }, [g, isPayer, isSpender]);
  useEffect(() => void refresh().catch(() => {}), [refresh]);

  async function go(name: string, prepare: (m: Sdk) => ReturnType<Parameters<typeof runWithRetry>[1]>, text: string, sponsored = false) {
    setBusy(name);
    setProblem(null);
    setSaid(null);
    setAgain(false);
    try {
      const m = await sdk();
      const sent = await m.runWithRetry(net, () => prepare(m), wallet.sign, sponsored ? m.httpSponsor : undefined, () => setAgain(true));
      setSaid({ text, hash: sent.hash });
      setAmount("");
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      setProblem(asProblem(e));
    }
    setAgain(false);
    setBusy("");
  }

  const open = !ended && g.remaining > 0n;
  const want = parseAmount(amount);
  return (
    <div>
      {!wallet.address && open && (
        <>
          <button type="button" className="btn" onClick={() => { setProblem(null); wallet.connect().catch((e) => setProblem(asProblem(e))); }}>Connect wallet</button>
          <p className="mt-2 text-sm text-soft">Connect as {short(g.spender)} to take money, or as {short(g.from)} to end this early.</p>
        </>
      )}
      {wallet.address && !isPayer && !isSpender && open && (
        <p>The wallet you connected isn&apos;t part of this approval. Switch to {short(g.spender)} or {short(g.from)} to use it.</p>
      )}
      {isSpender && open && needsUsdc && (
        <div>
          <p>Your wallet can&apos;t hold USDC yet. Turning it on sets aside 0.5 XLM and costs a tiny fee.</p>
          <button type="button" className="btn mt-3" disabled={!!busy} onClick={() => void go("usdc", (m) => m.prepareTrustline(net, g.spender), "USDC is on. You can take money now.")}>
            {busy ? "Sign in your wallet…" : "Turn on USDC"}
          </button>
        </div>
      )}
      {isSpender && open && !needsUsdc && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!want) return setProblem(new Problem("Enter an amount above zero.", "Use numbers only, such as 5 or 2.50.", "amount"));
            if (want > g.remaining) return setProblem(new Problem("That is more than what is left.", `Take ${formatAmount(g.remaining)} ${g.code} or less.`, "remaining"));
            void go("take", (m) => m.preparePull(net, g.spender, g.id, want), `You took ${formatAmount(want)} ${g.code}.`, true);
          }}
        >
          <label htmlFor="take" className="font-semibold">Amount to take, in {g.code}</label>
          <div className="mt-1.5 flex gap-3">
            <input id="take" className="field num" inputMode="decimal" autoComplete="off" value={amount} disabled={!!busy} onChange={(e) => setAmount(e.target.value)} placeholder={`Up to ${formatAmount(g.remaining)}`} />
            <button type="submit" className="btn shrink-0" disabled={!!busy}>{busy ? "Sign…" : "Take"}</button>
          </div>
        </form>
      )}
      {isPayer && open && (
        <button type="button" className="btn btn-line" disabled={!!busy} onClick={() => void go("stop", (m) => m.prepareStop(net, g.from, g.id), "Ended. Nothing more can be taken.", true)}>
          {busy === "stop" ? "Sign in your wallet…" : "End now"}
        </button>
      )}
      {wallet.address && ended && g.remaining > 0n && (
        <div>
          <button type="button" className="btn btn-line" disabled={!!busy} onClick={() => void go("sweep", (m) => m.prepareSweep(net, wallet.address!, g.id), "Tidied up.", true)}>
            {busy === "sweep" ? "Sign in your wallet…" : "Tidy up"}
          </button>
          <p className="mt-2 text-sm text-soft">Optional. This marks what was never taken as closed. Nobody can draw it either way.</p>
        </div>
      )}
      {isPayer && clearable && (
        <div className="mt-4">
          <button type="button" className="btn btn-line" disabled={!!busy} onClick={() => void go("clear", (m) => m.prepareClear(net, g.from, g.code!), "Token permission cleared.")}>
            {busy === "clear" ? "Sign in your wallet…" : "Also clear the token permission"}
          </button>
          <p className="mt-2 text-sm text-soft">Optional. What&apos;s left of it is harmless, because Sundial has nothing open to draw from. You pay this small fee.</p>
        </div>
      )}
      {again && <p role="status" className="mt-3">Something changed on the network while you were signing, so that one was dropped. Please sign once more.</p>}
      <p role="status">{said && <span className="mt-4 block font-semibold">{said.text} <a className="link font-normal" href={txUrl(net, said.hash)} target="_blank" rel="noreferrer">See the transaction</a></span>}</p>
      <ProblemNote problem={problem} />
    </div>
  );
}
