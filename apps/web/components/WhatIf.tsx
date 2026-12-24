"use client";
import { useEffect, useState } from "react";
import { horizonSource, recentClose } from "@/lib/ledgers";
import { MAINNET_HORIZON } from "@/lib/net";
import { Dial } from "./Dial";

export function WhatIf() {
  const [speed, setSpeed] = useState(5);
  const [live, setLive] = useState<number | null>(null);
  useEffect(() => {
    const src = horizonSource(MAINNET_HORIZON);
    src.range().then(({ latest }) => recentClose(src, latest)).then(setLive).catch(() => {});
  }, []);
  const lasts = (30 * speed) / 5;
  const text = Number.isInteger(lasts) ? String(lasts) : lasts.toFixed(1);
  return (
    <section className="page grid items-center gap-x-14 gap-y-8 py-16 md:grid-cols-2" aria-labelledby="whatif">
      <div>
        <h2 id="whatif">What if ledgers close faster?</h2>
        <p className="mt-4 max-w-prose">
          Ledgers average {live ? <strong className="num">{live.toFixed(2)} seconds</strong> : "about 5.0 seconds"} today{live && " (last 24 hours, read live)"}, so new approvals are on time right now. They drifted in September and will again when the speed changes.
        </p>
        <div className="mt-6" data-tour="whatif">
          <label htmlFor="speed" className="flex items-baseline justify-between font-semibold">
            One ledger every <output className="num font-display text-2xl font-normal" htmlFor="speed">{speed.toFixed(1)} s</output>
          </label>
          <input id="speed" type="range" min={2.5} max={5} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-valuetext={`${speed.toFixed(1)} seconds`} />
          <div className="flex justify-between text-sm text-soft"><span>2.5 s, Stellar&apos;s target</span><span>5.0 s, today</span></div>
        </div>
      </div>
      <figure>
        <Dial promised={30 / 34} shade={lasts / 34} ticks={34} gap labels={{ promised: "30 days", shade: `${text} days`, together: "30 days" }} description={`At ${speed.toFixed(1)} seconds a ledger, a 30-day approval would last ${text} days.`} />
        <figcaption className="mt-3 text-center">
          <span className="text-lg">A 30-day approval would last <strong className="num">{text} days</strong>.</span>
          <span className="block text-sm text-soft">Projection, not history.</span>
        </figcaption>
      </figure>
    </section>
  );
}
