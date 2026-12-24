"use client";
import type { Driver } from "driver.js";
import { EXAMPLE_GRANT as example, net } from "@/lib/net";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from "react";

const SEEN = "sundial.tour";

interface Step {
  path: string;
  target: string;
  title: string;
  text: string;
}

const STEPS: Step[] = [
  { path: "/", target: "replay", title: "Start with a real date", text: "This approval was made on 13 August 2026 for 30 days. The page replays it against Stellar's own history. You can pick any other date." },
  { path: "/", target: "hands", title: "Two hands, one promise", text: "The amber hand is the date promised. The shadow is when it really ended: 3 days 18 hours later." },
  { path: "/", target: "whatif", title: "It can go the other way", text: "Drag this. At 2.5 seconds a ledger, a 30-day approval lasts 15 days." },
  example
    ? { path: `/a/${example}`, target: "approval", title: "An approval that keeps its date", text: `This one is live on ${net.name === "mainnet" ? "Stellar mainnet" : "Stellar's test network, with test money"}. The end date is a moment in time, so ledger speed can't move it.` }
    : { path: "/proof", target: "contract", title: "The contract", text: "The contract's address, its code fingerprint and how much it has been used are all here." },
  { path: "/proof", target: "experiment", title: "The speed experiment", text: "We run both kinds of approval on a local network with fast ledgers, and record what happens to each." },
  { path: "/proof", target: "limits", title: "What it can't do", text: "These are the limits, in plain words. That's the tour. Make an approval whenever you're ready." },
];

const Ctx = createContext<() => void>(() => {});

export function TourProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [step, setStep] = useState<number | null>(null);
  const driver = useRef<Driver>(null);

  const start = useCallback(() => setStep(0), []);
  const stop = useCallback(() => {
    setStep(null);
    try {
      localStorage.setItem(SEEN, "1");
    } catch {
      // Private browsing: the tour may offer itself again, which is fine.
    }
  }, []);

  useEffect(() => {
    if (path !== "/") return;
    let seen = true;
    try {
      seen = localStorage.getItem(SEEN) !== null;
    } catch {}
    if (seen) return;
    // Let the hands finish their first sweep before talking over them.
    const t = setTimeout(() => setStep((s) => s ?? 0), 2500);
    return () => clearTimeout(t);
    // Only when the page first loads, not on every return to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step === null) {
      driver.current?.destroy();
      driver.current = null;
      return;
    }
    const s = STEPS[step];
    if (path !== s.path) {
      driver.current?.destroy();
      driver.current = null;
      router.push(s.path);
      return;
    }
    let gone = false;
    (async () => {
      const { driver: make } = await import("driver.js");
      const find = () => document.querySelector<HTMLElement>(`[data-tour="${s.target}"]`);
      for (let i = 0; i < 100 && !find(); i++) await new Promise((r) => setTimeout(r, 100));
      const element = find();
      if (gone || !element) return;
      driver.current ??= make({
        animate: !matchMedia("(prefers-reduced-motion: reduce)").matches,
        overlayColor: "#0b1020",
        overlayOpacity: 0.6,
        stagePadding: 8,
        stageRadius: 8,
        popoverClass: "sundial-tour",
      });
      driver.current.setConfig({ ...driver.current.getConfig(), onDestroyStarted: stop });
      driver.current.highlight({
        element,
        popover: {
          title: s.title,
          description: s.text,
          showButtons: step > 0 ? ["next", "previous", "close"] : ["next", "close"],
          showProgress: true,
          progressText: `${step + 1} of ${STEPS.length}`,
          nextBtnText: step === STEPS.length - 1 ? "Finish" : "Next",
          prevBtnText: "Back",
          onNextClick: () => (step === STEPS.length - 1 ? stop() : setStep(step + 1)),
          onPrevClick: () => setStep(step - 1),
          onCloseClick: stop,
        },
      });
    })();
    return () => {
      gone = true;
    };
  }, [step, path, router, stop]);

  return <Ctx value={useMemo(() => start, [start])}>{children}</Ctx>;
}

export function TourButton() {
  const start = use(Ctx);
  return (
    <button type="button" className="link mt-6 py-2" onClick={start}>
      Take the 60-second tour
    </button>
  );
}
