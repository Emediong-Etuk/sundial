"use client";
import { type ReactNode, useState } from "react";
import type { Problem } from "@/lib/problem";

export const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-4)}`;

export function ProblemNote({ problem, children }: { problem: Problem | null; children?: ReactNode }) {
  return (
    <div role="alert" className={problem ? "mt-4 border-l-4 border-alarm pl-4" : ""}>
      {problem && (
        <>
          <p className="font-semibold">{problem.message}</p>
          <p>{problem.fix}</p>
          {children}
        </>
      )}
    </div>
  );
}

export function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-line"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          // The text is on screen beside this button, so it can still be copied by hand.
        }
      }}
    >
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </button>
  );
}
