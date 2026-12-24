import { DAY } from "./when";

/** The assumption most Stellar tools make: 5 seconds a ledger. */
export const LEDGERS_PER_DAY = 17_280;

export interface Ledger {
  sequence: number;
  closedAt: number;
}

/** Thrown when Horizon no longer has, or never had, the ledger we need. */
export class HistoryMissing extends Error {}

export interface LedgerSource {
  /** Oldest and newest ledgers this server can answer for. */
  range(): Promise<{ oldest: Ledger; latest: Ledger }>;
  get(sequence: number): Promise<Ledger>;
}

export function horizonSource(url: string, fetcher: typeof fetch = fetch): LedgerSource {
  const cache = new Map<number, Promise<Ledger>>();
  const json = async (path: string) => {
    const r = await fetcher(`${url}${path}`, { signal: AbortSignal.timeout(12_000) });
    if (r.status === 404 || r.status === 410) throw new HistoryMissing(path);
    if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
    return r.json();
  };
  const parse = (l: { sequence: number; closed_at: string }): Ledger => ({
    sequence: l.sequence,
    closedAt: Math.floor(Date.parse(l.closed_at) / 1000),
  });
  const get = (sequence: number) => {
    let hit = cache.get(sequence);
    if (!hit) {
      hit = json(`/ledgers/${sequence}`).then(parse);
      cache.set(sequence, hit);
      hit.catch(() => cache.delete(sequence));
    }
    return hit;
  };
  return {
    get,
    async range() {
      const root = await json("/");
      const [oldest, latest] = await Promise.all([
        // One past the elder ledger, which may be pruned while we search.
        get(root.history_elder_ledger + 1),
        get(root.history_latest_ledger),
      ]);
      return { oldest, latest };
    },
  };
}

/**
 * The last ledger that closed at or before `time`.
 * Interpolates first, because ledgers are nearly evenly spaced, and falls back to
 * plain halving every other step so an odd stretch of history cannot stall it.
 */
export async function ledgerAt(
  src: LedgerSource,
  time: number,
  bounds?: { oldest: Ledger; latest: Ledger },
): Promise<Ledger> {
  const { oldest, latest } = bounds ?? (await src.range());
  if (time < oldest.closedAt) throw new HistoryMissing(`before ledger ${oldest.sequence}`);
  if (time >= latest.closedAt) return latest;
  let lo = oldest;
  let hi = latest;
  for (let step = 0; hi.sequence - lo.sequence > 1; step++) {
    const gap = hi.sequence - lo.sequence;
    const guess =
      step % 2 === 0
        ? Math.round((gap * (time - lo.closedAt)) / Math.max(1, hi.closedAt - lo.closedAt))
        : gap >> 1;
    const mid = await src.get(lo.sequence + Math.min(gap - 1, Math.max(1, guess)));
    if (mid.closedAt <= time) lo = mid;
    else hi = mid;
  }
  return lo;
}

export const averageClose = (a: Ledger, b: Ledger) =>
  (b.closedAt - a.closedAt) / (b.sequence - a.sequence);

export interface Replay {
  start: Ledger;
  /** The ledger the approval was really set to end on. */
  endLedger: number;
  /** When that ledger closed, or is expected to. */
  endedAt: number;
  promisedAt: number;
  days: number;
  /** False when the end ledger has not closed yet and `endedAt` is an estimate. */
  settled: boolean;
}

/** What a day-count approval made at `start` promised, and when it really ended. */
export async function replay(src: LedgerSource, time: number, days: number): Promise<Replay> {
  const bounds = await src.range();
  const start = await ledgerAt(src, time, bounds);
  return settle(src, start, days, bounds.latest);
}

export async function settle(
  src: LedgerSource,
  start: Ledger,
  days: number,
  latest: Ledger,
): Promise<Replay> {
  const endLedger = start.sequence + Math.round(days * LEDGERS_PER_DAY);
  const promisedAt = start.closedAt + Math.round(days * DAY);
  if (endLedger <= latest.sequence) {
    const end = await src.get(endLedger);
    return { start, endLedger, endedAt: end.closedAt, promisedAt, days, settled: true };
  }
  const speed = await recentClose(src, latest);
  const endedAt = Math.round(latest.closedAt + (endLedger - latest.sequence) * speed);
  return { start, endLedger, endedAt, promisedAt, days, settled: false };
}

/** Average close over the last day of ledgers, in seconds. */
export async function recentClose(src: LedgerSource, latest: Ledger): Promise<number> {
  return averageClose(await src.get(latest.sequence - LEDGERS_PER_DAY), latest);
}

/** The opening example. These are the ledgers `npm run verify` rechecks. */
export const EXAMPLE: Replay = {
  start: { sequence: 63_940_046, closedAt: Date.UTC(2026, 7, 13, 22, 29, 57) / 1000 },
  endLedger: 64_458_446,
  endedAt: Date.UTC(2026, 8, 16, 17, 0, 6) / 1000,
  promisedAt: Date.UTC(2026, 7, 13, 22, 29, 57) / 1000 + 30 * DAY,
  days: 30,
  settled: true,
};

/** The same 518,400 ledgers, starting where the first window ended. */
export const EXAMPLE_AFTER: Replay = {
  start: { sequence: 64_458_446, closedAt: EXAMPLE.endedAt },
  endLedger: 64_976_846,
  endedAt: Date.UTC(2026, 9, 16, 17, 0, 12) / 1000,
  promisedAt: EXAMPLE.endedAt + 30 * DAY,
  days: 30,
  settled: true,
};
