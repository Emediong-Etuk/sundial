"use client";
import { useEffect, useRef, useState } from "react";
import { formatAmount } from "@/lib/amount";
import { net, TOKENS } from "@/lib/net";

/** Real numbers, read from the contract in the visitor's browser. */
export function Usage({ team }: { team: string[] }) {
  const [text, setText] = useState("Reading the contract…");
  const here = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const read = async () => {
      const { getNextId, listGrants } = await import("@/lib/contract");
      const n = Number(await getNextId(net)) - 1;
      const grants = await listGrants(net, Array.from({ length: n }, (_, i) => BigInt(i + 1)));
      const ours = new Set(team);
      const people = new Set(grants.flatMap((g) => [g.from, g.spender]).filter((a) => !ours.has(a)));
      const sums = TOKENS.map((c) => `${formatAmount(grants.filter((g) => g.code === c).reduce((s, g) => s + g.amount, 0n))} ${c}`);
      setText(`${n} ${n === 1 ? "approval" : "approvals"} made, for ${sums.join(" and ")} in total. ${people.size} ${people.size === 1 ? "person" : "people"} outside the team ${people.size === 1 ? "has" : "have"} paid or been approved.`);
    };
    // Wait until this is nearly in view: the Stellar SDK is a big download for one sentence.
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      read().catch(() => setText("We can't reach Stellar right now, so there are no numbers to show."));
    });
    seen.observe(here.current!);
    return () => seen.disconnect();
  }, [team]);
  return <p ref={here} className="num mt-3 text-lg" role="status">{text}</p>;
}
