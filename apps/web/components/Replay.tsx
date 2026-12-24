"use client";
import { useEffect, useRef, useState } from "react";
import { averageClose, EXAMPLE, HistoryMissing, horizonSource, type LedgerSource, type Replay as Result, replay } from "@/lib/ledgers";
import { MAINNET_HORIZON } from "@/lib/net";
import { DAY, formatDate, formatSpan, formatTime } from "@/lib/when";
import { Dial } from "./Dial";

const LENGTHS = [7, 30, 60, 89];
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Even at a steady 5 seconds, a month of ledgers lands a few minutes off. That isn't the bug. */
const ON_TIME = 15 * 60;

export function Replay() {
  const source = useRef<LedgerSource>(null);
  const [date, setDate] = useState(iso(EXAMPLE.start.closedAt));
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Result>(EXAMPLE);
  const [origin, setOrigin] = useState<"saved" | "live">("saved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [limits, setLimits] = useState({ min: "", max: "" });
  const run = useRef(0);

  useEffect(() => {
    // Recheck the bundled example against mainnet before calling it live.
    const src = (source.current = horizonSource(MAINNET_HORIZON));
    let gone = false;
    Promise.all([src.get(EXAMPLE.start.sequence), src.get(EXAMPLE.endLedger), src.range()])
      .then(([a, b, range]) => {
        if (gone) return;
        setLimits({ min: iso(range.oldest.closedAt + DAY), max: iso(range.latest.closedAt - DAY) });
        if (run.current === 0 && a.closedAt === EXAMPLE.start.closedAt && b.closedAt === EXAMPLE.endedAt) setOrigin("live");
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);

  function look(nextDate: string, nextDays: number) {
    setDate(nextDate);
    setDays(nextDays);
    const t = Date.parse(`${nextDate}T00:00:00Z`) / 1000;
    if (Number.isNaN(t)) return;
    const mine = ++run.current;
    setBusy(true);
    setTimeout(async () => {
      if (run.current !== mine) return;
      try {
        const result = await replay(source.current!, t, nextDays);
        if (run.current !== mine) return;
        setR(result);
        setOrigin("live");
        setNote("");
      } catch (e) {
        if (run.current !== mine) return;
        setR(EXAMPLE);
        setOrigin("saved");
        setNote(
          e instanceof HistoryMissing
            ? "Mainnet history doesn't go back that far here, so this is our saved example. Try a later date."
            : "We can't reach Stellar's history right now, so this is our saved example.",
        );
      }
      setBusy(false);
    }, 350);
  }

  const start = r.start.closedAt;
  const drift = r.endedAt - r.promisedAt;
  const span = Math.max(r.promisedAt, r.endedAt) - start;
  const scale = span * 1.14;
  const onTime = Math.abs(drift) < ON_TIME;
  const verdict = onTime ? "On time" : `${formatSpan(drift)} ${drift > 0 ? "late" : "early"}`;
  const speed = averageClose(r.start, { sequence: r.endLedger, closedAt: r.endedAt });

  return (
    <section aria-labelledby="replay-title" data-tour="replay">
      <h2 id="replay-title" className="sr-only">Replay a past approval</h2>
      <div data-tour="hands" className={`transition-opacity ${busy ? "opacity-50" : ""}`} aria-busy={busy}>
        <Dial
          promised={(r.promisedAt - start) / scale}
          shade={(r.endedAt - start) / scale}
          ticks={Math.round(scale / DAY)}
          gap
          labels={{ promised: "Promised", shade: r.settled ? "Ended" : "On course", together: "On time" }}
          description={`A ${r.days}-day approval made on ${formatDate(start)}. Promised to end ${formatDate(r.promisedAt)}. ${r.settled ? "Ended" : "On course to end"} ${formatDate(r.endedAt)}. ${verdict}.`}
        />
      </div>
      <p className="mt-3 text-center font-display text-4xl sm:text-5xl" aria-live="polite" data-testid="verdict">{verdict}</p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 text-[.95rem]">
        <Moment swatch="bg-sun" name="Date promised" t={r.promisedAt} />
        <Moment swatch="bg-shade" name={r.settled ? "Date it really ended" : "Date it's on course for"} t={r.endedAt} />
      </dl>
      <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-4 border-t border-line pt-5">
        <label className="grow basis-40 text-sm font-semibold">
          Approved on
          <input
            type="date"
            className="field num mt-1 font-normal"
            value={date}
            min={limits.min}
            max={limits.max}
            onChange={(e) => look(e.target.value, days)}
          />
        </label>
        <fieldset className="grow basis-56">
          <legend className="text-sm font-semibold">For</legend>
          <div className="mt-1 grid grid-cols-4 overflow-hidden rounded-md border-[1.5px] border-edge">
            {LENGTHS.map((d) => (
              <label key={d} className="relative grid min-h-[2.8rem] place-items-center bg-raised text-sm has-checked:bg-ink has-checked:font-semibold has-checked:text-paper has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-shade">
                <input type="radio" name="days" className="absolute inset-0 cursor-pointer opacity-0" checked={days === d} onChange={() => look(date, d)} />
                {d} days
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <p className="mt-4 text-sm text-soft">
        <span className="font-semibold text-ink" data-testid="origin">{origin === "live" ? "Read live from Stellar mainnet." : "Saved data."}</span>{" "}
        {note || (
          <>
            From ledger <LedgerLink n={r.start.sequence} /> to {r.settled ? <LedgerLink n={r.endLedger} /> : <span className="num">{r.endLedger.toLocaleString("en-GB")}, which hasn&apos;t closed yet</span>}, ledgers averaged {speed.toFixed(2)} seconds.{onTime && drift !== 0 && ` That puts it ${formatSpan(drift)} ${drift > 0 ? "after" : "before"} the exact time.`}
          </>
        )}
      </p>
    </section>
  );
}

function Moment({ swatch, name, t }: { swatch: string; name: string; t: number }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-soft">
        <span className={`size-2.5 shrink-0 rounded-full ${swatch}`} aria-hidden />
        {name}
      </dt>
      <dd className="num mt-0.5 font-semibold">
        {formatDate(t)}
        <span className="block font-normal text-soft">{formatTime(t)} UTC</span>
      </dd>
    </div>
  );
}

export function LedgerLink({ n }: { n: number }) {
  return (
    <a className="link num" href={`${MAINNET_HORIZON}/ledgers/${n}`} target="_blank" rel="noreferrer">
      {n.toLocaleString("en-GB")}
    </a>
  );
}
