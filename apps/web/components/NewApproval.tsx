"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatAmount, parseAmount } from "@/lib/amount";
import { checkDraft, type Draft, type Issue, looksValid } from "@/lib/draft";
import { FRIENDBOT, isLaunched, net, TOKENS, type TokenCode, txUrl } from "@/lib/net";
import { asProblem, type Problem } from "@/lib/problem";
import { DAY, formatMoment, fromLocalInput, localZone, nowSeconds, toLocalInput } from "@/lib/when";
import { Copy, ProblemNote, short } from "./ui";
import { useWallet } from "./Wallet";

/** The Stellar SDK is large, so it loads when someone starts filling in the form. */
const sdk = async () => ({
  ...(await import("@/lib/checks")),
  ...(await import("@/lib/contract")),
  ...(await import("@/lib/submit")),
});

type Stage = "edit" | "checking" | "signing" | "resigning";
const BUTTON: Record<Stage, string> = {
  edit: "Approve",
  checking: "Checking…",
  signing: "Sign in your wallet…",
  resigning: "Sign once more…",
};

export function NewApproval() {
  const wallet = useWallet();
  const [who, setWho] = useState("");
  const [code, setCode] = useState<TokenCode>(net.name === "testnet" ? "XLM" : "USDC");
  const [amount, setAmount] = useState("");
  const [until, setUntil] = useState("");
  const [zone, setZone] = useState("UTC");
  const [touched, setTouched] = useState<Set<Issue["field"]>>(new Set());
  const [chain, setChain] = useState<{ key: string; issues: Issue[] } | null>(null);
  const [stage, setStage] = useState<Stage>("edit");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [isAddress, setIsAddress] = useState(() => looksValid);
  const [funded, setFunded] = useState(0);
  const [done, setDone] = useState<{ id: string; hash: string } | null>(null);

  useEffect(() => {
    // Dates depend on the visitor's clock and zone, so they are set after the page loads.
    const t = nowSeconds() + 7 * DAY;
    setUntil(toLocalInput(t - (t % 3600)));
    setZone(localZone());
  }, []);

  const draft: Draft = useMemo(
    () => ({ from: wallet.address, spender: who.trim(), code, amount: parseAmount(amount), endsAt: fromLocalInput(until) }),
    [wallet.address, who, code, amount, until],
  );
  const local = checkDraft(draft, nowSeconds(), isAddress);
  const ready = local.length === 0;
  const key = JSON.stringify([draft.from, draft.spender, code, amount, funded]);

  useEffect(() => {
    if (!ready || !draft.from || !isLaunched()) return;
    let gone = false;
    const t = setTimeout(() => {
      sdk()
        .then((s) => s.checkChain(net, draft as Draft & { from: string; amount: bigint }))
        .then((issues) => !gone && setChain({ key, issues }))
        .catch(() => {});
    }, 500);
    return () => {
      gone = true;
      clearTimeout(t);
    };
    // `key` holds everything these checks read. The end date does not change them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);

  const issues = [...local.filter((i) => touched.has(i.field)), ...(chain?.key === key ? chain.issues : [])];
  const touch = (f: Issue["field"]) => setTouched((s) => new Set(s).add(f));

  async function submit() {
    setTouched(new Set(["who", "amount", "until"]));
    setProblem(null);
    if (!wallet.address) {
      await wallet.connect().catch((e) => setProblem(asProblem(e)));
      return;
    }
    if (!ready) {
      document.querySelector<HTMLElement>(`[name="${local[0].field}"]`)?.focus();
      return;
    }
    setStage("checking");
    try {
      const { checkChain, httpSponsor, isAddress: exact, prepareGrant, runWithRetry } = await sdk();
      if (!exact(draft.spender)) {
        setIsAddress(() => exact);
        return setStage("edit");
      }
      const full = draft as Draft & { from: string; amount: bigint; endsAt: number };
      const found = await checkChain(net, full);
      setChain({ key, issues: found });
      if (found.some((i) => i.level === "stop")) return setStage("edit");
      const sent = await runWithRetry(
        net,
        async () => {
          const tx = await prepareGrant(net, full);
          setStage((s) => (s === "resigning" ? s : "signing"));
          return tx;
        },
        wallet.sign,
        httpSponsor,
        () => setStage("resigning"),
      );
      setDone({ id: String(sent.value), hash: sent.hash });
    } catch (e) {
      setProblem(asProblem(e));
    }
    setStage("edit");
  }

  if (done) return <Share {...done} />;

  const busy = stage !== "edit";
  const props = (f: Issue["field"]) => {
    const mine = issues.filter((i) => i.field === f);
    return {
      name: f,
      onBlur: () => touch(f),
      disabled: busy,
      "aria-invalid": mine.some((i) => i.level === "stop"),
      "aria-describedby": mine.length ? `${f}-help` : undefined,
    };
  };
  return (
    <form
      noValidate
      onFocus={() => void sdk().then((s) => setIsAddress(() => s.isAddress)).catch(() => {})}
      className="grid gap-x-16 gap-y-10 lg:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-6">
        <div>
          <label htmlFor="who" className="font-semibold">Who can take money?</label>
          <input id="who" {...props("who")} className="field num mt-1.5" placeholder="G…" autoComplete="off" spellCheck={false} autoCapitalize="characters" value={who} onChange={(e) => setWho(e.target.value)} />
          <Help field="who" issues={issues} onFunded={() => setFunded((n) => n + 1)} />
        </div>
        <fieldset disabled={busy}>
          <legend className="font-semibold">Which money?</legend>
          <div className="mt-1.5 grid grid-cols-2 overflow-hidden rounded-md border-[1.5px] border-edge">
            {TOKENS.map((t) => (
              <label key={t} className="relative grid min-h-12 place-items-center bg-raised has-checked:bg-ink has-checked:font-semibold has-checked:text-paper has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-shade">
                <input type="radio" name="token" className="absolute inset-0 cursor-pointer opacity-0" checked={code === t} onChange={() => setCode(t)} />
                {t}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="amount" className="font-semibold">How much, at most?</label>
          <input id="amount" {...props("amount")} className="field num mt-1.5" inputMode="decimal" placeholder={code === "USDC" ? "Up to 50" : "Up to 400"} autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Help field="amount" issues={issues} onFunded={() => setFunded((n) => n + 1)} />
        </div>
        <div>
          <label htmlFor="until" className="font-semibold">Until when?</label>
          <input id="until" {...props("until")} type="datetime-local" className="field num mt-1.5" value={until} onChange={(e) => { setUntil(e.target.value); touch("until"); }} />
          <Help field="until" issues={issues} />
        </div>
      </div>
      <div className="self-start lg:sticky lg:top-8">
        <h2 className="text-lg! font-sans! font-semibold!">What you&apos;re agreeing to</h2>
        <p className="mt-2 font-display text-2xl leading-snug sm:text-3xl" data-testid="sentence">
          <Slot ok={!local.some((i) => i.field === "who")}>{draft.spender ? short(draft.spender) : "Someone"}</Slot> can take up to{" "}
          <Slot ok={draft.amount !== null}>{draft.amount ? formatAmount(draft.amount) : "…"} {code}</Slot> from your wallet until{" "}
          <Slot ok={!local.some((i) => i.field === "until")}>{draft.endsAt ? formatMoment(draft.endsAt, zone) : "…"}</Slot>.
        </p>
        {draft.endsAt && zone !== "UTC" && <p className="mt-2 text-soft">That&apos;s {formatMoment(draft.endsAt)}.</p>}
        <p className="mt-5">This is an approval, not a reservation. If your wallet is empty, they cannot draw. You can end it early at any time.</p>
        <button type="submit" className="btn mt-6 w-full sm:w-auto" disabled={busy || !isLaunched()}>
          {wallet.address ? BUTTON[stage] : "Connect wallet"}
        </button>
        {!isLaunched() && <p className="mt-3 font-semibold">Sundial isn&apos;t on this network yet, so approvals are switched off.</p>}
        {stage === "resigning" && <p className="mt-3" role="status">Something changed on the network while you were signing, so that one was dropped. Nothing was approved. Please sign again.</p>}
        <ProblemNote problem={problem} />
        <p className="mt-5 text-sm text-soft">Unaudited. Limits are low on purpose.</p>
      </div>
    </form>
  );
}

const Slot = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <span className={ok ? "text-sun-text" : "text-soft"}>{children}</span>
);

function Help({ field, issues, onFunded }: { field: Issue["field"]; issues: Issue[]; onFunded?: () => void }) {
  const mine = issues.filter((i) => i.field === field);
  return (
    <div id={`${field}-help`} aria-live="polite">
      {mine.map((i) => (
        <p key={i.text} className="mt-1.5 text-sm">
          <strong className={i.level === "stop" ? "text-alarm" : ""}>{i.text}</strong> {net.name === "testnet" && i.inactive ? "" : i.fix}
        </p>
      ))}
      {net.name === "testnet" && onFunded && mine.map((i) => i.inactive && <FreeXlm key={i.inactive} to={i.inactive} onFunded={onFunded} />)}
    </div>
  );
}

/** Test network only. Stellar's faucet creates the account and gives it 10,000 test XLM. */
function FreeXlm({ to, onFunded }: { to: string; onFunded(): void }) {
  const [state, setState] = useState<"" | "busy" | "failed">("");
  return (
    <>
      <button
        type="button"
        className="btn btn-line mt-3"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          const ok = await fetch(`${FRIENDBOT}/?addr=${to}`).then((r) => r.ok, () => false);
          setState(ok ? "" : "failed");
          if (ok) onFunded();
        }}
      >
        {state === "busy" ? "Adding test XLM…" : "Add free test XLM"}
      </button>
      {state === "failed" && <p className="mt-1.5 text-sm">Stellar&apos;s test faucet didn&apos;t answer. Wait a minute and try again.</p>}
    </>
  );
}

function Share({ id, hash }: { id: string; hash: string }) {
  const url = `${location.origin}/a/${id}`;
  const [qr, setQr] = useState("");
  useEffect(() => {
    import("qrcode").then((q) => q.toDataURL(url, { margin: 2, width: 440, color: { dark: "#1b2436", light: "#fbf7ed" } })).then(setQr).catch(() => {});
  }, [url]);
  return (
    <div className="grid items-start gap-10 md:grid-cols-[1fr_auto]" role="status">
      <div>
        <h2>Approved. Now send them this link.</h2>
        <p className="num mt-4 text-lg break-all">{url}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Copy text={url} label="Copy link" />
          <Link href={`/a/${id}`} className="btn">Open approval</Link>
        </div>
        <p className="mt-6">They open it, connect their wallet, and take what they need. You can use the same link to end it early.</p>
        <a className="link mt-3 inline-block" href={txUrl(net, hash)} target="_blank" rel="noreferrer">See the transaction</a>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img src={qr} alt="QR code for the approval link" width={220} height={220} className="rounded-md" />}
    </div>
  );
}
