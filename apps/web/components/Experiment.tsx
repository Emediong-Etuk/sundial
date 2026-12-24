"use client";
import { useState } from "react";

export interface ExperimentLog {
  ranAt: string;
  promisedSeconds: number;
  secondsPerLedger: number;
  plain: { lastSuccessSecond: number };
  sundial: { lastSuccessSecond: number };
  attempts: { kind: "plain" | "sundial"; second: number; ledger: number; time: string; ok: boolean; detail: string }[];
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const ROWS = [
  { kind: "plain", name: "Normal approval", color: "var(--shade)" },
  { kind: "sundial", name: "Sundial", color: "var(--sun)" },
] as const;

/** One row per kind of approval, one mark per draw attempt. Filled went through, hollow was refused. */
export function Experiment({ log }: { log: ExperimentLog }) {
  const [on, setOn] = useState<ExperimentLog["attempts"][number] | null>(null);
  const end = Math.max(...log.attempts.map((a) => a.second));
  const pct = (s: number) => `${(100 * s) / end}%`;
  return (
    <figure>
      <div className="relative mt-6 pb-8" onMouseLeave={() => setOn(null)}>
        {ROWS.map((r) => (
          <div key={r.kind} className="mb-3">
            <p className="flex items-baseline gap-x-3">
              <span className="font-semibold">{r.name}</span>
              <span className="num text-soft">last draw at {clock(log[r.kind].lastSuccessSecond)}</span>
            </p>
            <div className="relative mx-1.5 h-9">
              <div className="absolute inset-x-0 top-1/2 border-t border-line" />
              {log.attempts.filter((a) => a.kind === r.kind).map((a) => (
                <span
                  key={a.time + a.ledger}
                  onMouseEnter={() => setOn(a)}
                  className="absolute top-0 grid h-9 w-2.5 -translate-x-1/2 place-items-center sm:w-3"
                  style={{ left: pct(a.second) }}
                >
                  <span
                    className="block w-[3px] rounded-full border sm:w-[.3rem] sm:border-[1.5px]"
                    style={{ borderColor: a.ok ? r.color : "var(--edge)", background: a.ok ? r.color : "transparent", height: a.ok ? "1.1rem" : ".45rem" }}
                  />
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className="pointer-events-none absolute inset-x-1.5 top-0 bottom-0" aria-hidden>
          <div className="absolute top-6 bottom-6 border-l-2 border-dashed border-ink" style={{ left: pct(log.promisedSeconds) }} />
          {[0, 120, 240, 360, 480].map((s) => (
            <span key={s} className="num absolute bottom-0 -translate-x-1/2 text-sm text-soft" style={{ left: pct(s), translate: s === 0 ? "-.375rem" : undefined }}>{clock(s)}</span>
          ))}
          <span className="num absolute bottom-0 -translate-x-1/2 text-sm font-semibold" style={{ left: pct(log.promisedSeconds) }}>{clock(log.promisedSeconds)}</span>
        </div>
      </div>
      <figcaption>
        <p className="num mt-3 min-h-12 text-sm" aria-live="off">
          {on
            ? `${clock(on.second)}, ledger ${on.ledger}, ${on.kind === "plain" ? "normal approval" : "Sundial"}: ${on.ok ? "draw went through" : `refused. ${on.detail}`}`
            : "Tall marks went through. Small hollow marks were refused. The dashed line is the ten minutes both approvals promised."}
        </p>
        <details>
          <summary className="link w-fit">Every attempt as a table</summary>
          <div className="mt-3 max-h-96 overflow-auto" tabIndex={0} role="region" aria-label="Every attempt">
            <table className="num w-full text-left text-sm">
              <thead className="sticky top-0 bg-paper"><tr><th className="py-1.5 pr-4">Time</th><th className="pr-4">Ledger</th><th className="pr-4">Approval</th><th>Result</th></tr></thead>
              <tbody>
                {log.attempts.map((a) => (
                  <tr key={a.kind + a.time + a.ledger} className="border-t border-line">
                    <td className="py-1.5 pr-4">{clock(a.second)}</td><td className="pr-4">{a.ledger}</td><td className="pr-4">{a.kind === "plain" ? "Normal" : "Sundial"}</td><td>{a.ok ? "Went through" : `Refused. ${a.detail}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figcaption>
    </figure>
  );
}
