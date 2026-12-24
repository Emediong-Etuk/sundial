import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { formatAmount, parseAmount } from "@/lib/amount";
import { isAddress } from "@/lib/checks";
import { checkDraft, type Draft } from "@/lib/draft";
import { assertAuthorizes } from "@/lib/contract";
import { decodeCall, looksLike } from "@/lib/history";
import {
  EXAMPLE,
  EXAMPLE_AFTER,
  HistoryMissing,
  horizonSource,
  type Ledger,
  ledgerAt,
  type LedgerSource,
  replay,
} from "@/lib/ledgers";
import { tokenId } from "@/lib/tokens";
import { asProblem, explainFailure } from "@/lib/problem";
import { DAY, formatMoment, formatSpan, fromLocalInput, toLocalInput } from "@/lib/when";
import { CONTRACT, net, NOW, OTHER } from "./helpers";

/** A made-up network whose ledgers slow down or speed up at given points. */
function fake(count: number, close: (seq: number) => number) {
  const times = [NOW];
  for (let i = 1; i <= count; i++) times.push(times[i - 1] + close(i));
  const at = (i: number): Ledger => ({ sequence: 1_000 + i, closedAt: Math.floor(times[i]) });
  const get = vi.fn(async (s: number) => at(s - 1_000));
  const src: LedgerSource = { get, range: async () => ({ oldest: at(0), latest: at(count) }) };
  return { src, at, get, count };
}

describe("amounts", () => {
  it("round-trips exactly", () => {
    for (const [text, v] of [["20", 200_000_000n], ["0.0000001", 1n], ["12.5", 125_000_000n]] as const) {
      expect(parseAmount(text)).toBe(v);
      expect(formatAmount(v)).toBe(text);
    }
  });
  it.each(["", "0", "-1", "1e3", "1,5", "0.00000001", ".5", "abc"])("refuses %j", (t) => expect(parseAmount(t)).toBeNull());
});

describe("dates", () => {
  it("names the city, not the zone id", () => {
    const t = Date.UTC(2027, 0, 31, 17, 0) / 1000;
    expect(formatMoment(t, "Africa/Lagos")).toBe("31 January 2027, 18:00 Lagos time");
    expect(formatMoment(t)).toBe("31 January 2027, 17:00 UTC");
  });
  it("shows the two units that matter", () => {
    expect(formatSpan(3 * DAY + 18 * 3600 + 1809)).toBe("3 days 18 hours");
    expect(formatSpan(61)).toBe("1 minute 1 second");
    expect(formatSpan(0)).toBe("0 seconds");
  });
  it("round-trips the form input", () => expect(fromLocalInput(toLocalInput(NOW - (NOW % 60)))).toBe(NOW - (NOW % 60)));
});

describe("finding a ledger by date", () => {
  const net3 = fake(60_000, (i) => (i < 20_000 ? 5.6 : i < 40_000 ? 5 : 2.5));
  it("returns the last ledger at or before the time, in few requests", async () => {
    for (const i of [1, 777, 19_999, 20_001, 39_990, 59_999]) {
      net3.get.mockClear();
      expect((await ledgerAt(net3.src, net3.at(i).closedAt)).sequence).toBe(1_000 + i);
      expect(net3.get.mock.calls.length).toBeLessThan(40);
    }
  });
  it("says so when history does not reach back that far", async () => {
    await expect(ledgerAt(net3.src, NOW - 1)).rejects.toBeInstanceOf(HistoryMissing);
  });
  it("replays a day-count approval on a slow network", async () => {
    const slow = fake(20_000, () => 6);
    const r = await replay(slow.src, NOW, 1);
    expect(r).toMatchObject({ settled: true, promisedAt: NOW + DAY, endedAt: NOW + 17_280 * 6 });
  });
  it("labels an end that has not happened yet as unsettled", async () => {
    const r = await replay(fake(20_000, () => 5).src, NOW, 2);
    expect(r).toMatchObject({ settled: false, endedAt: NOW + 2 * DAY });
  });
  it("turns a 404 from Horizon into missing history", async () => {
    const src = horizonSource("https://h", (async () => new Response("", { status: 404 })) as typeof fetch);
    await expect(src.get(5)).rejects.toBeInstanceOf(HistoryMissing);
  });
});

it("bundled example matches the published figures", () => {
  const days = (r: typeof EXAMPLE) => ((r.endedAt - r.start.closedAt) / DAY).toFixed(2);
  expect([days(EXAMPLE), days(EXAMPLE_AFTER)]).toEqual(["33.77", "30.00"]);
  expect(formatSpan(EXAMPLE.endedAt - EXAMPLE.promisedAt)).toBe("3 days 18 hours");
  for (const r of [EXAMPLE, EXAMPLE_AFTER]) expect(r.endLedger - r.start.sequence).toBe(518_400);
});

it("derives Circle's USDC contract from its issuer", () => {
  expect(tokenId(net, "USDC")).toBe("CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75");
});

describe("checking a draft", () => {
  const me = Keypair.random().publicKey();
  const good: Draft = { from: me, spender: Keypair.random().publicKey(), code: "USDC", amount: 1n, endsAt: NOW + 7 * DAY };
  const fields = (d: Partial<Draft>) => checkDraft({ ...good, ...d }, NOW, isAddress).map((i) => i.field);
  it("passes a good one", () => expect(fields({})).toEqual([]));
  it("catches each problem, with a fix", () => {
    expect(fields({ spender: "nope" })).toEqual(["who"]);
    expect(fields({ spender: CONTRACT })).toEqual(["who"]);
    const typo = good.spender.slice(0, -1) + (good.spender.endsWith("A") ? "B" : "A");
    expect(fields({ spender: typo })).toEqual(["who"]);
    expect(fields({ spender: me })).toEqual(["who"]);
    expect(fields({ amount: null })).toEqual(["amount"]);
    expect(fields({ amount: 500_000_001n })).toEqual(["amount"]);
    expect(fields({ code: "XLM", amount: 4_000_000_000n })).toEqual([]);
    expect(fields({ endsAt: null })).toEqual(["until"]);
    expect(fields({ endsAt: NOW })).toEqual(["until"]);
    expect(fields({ endsAt: NOW + 90 * DAY })).toEqual(["until"]);
    for (const i of checkDraft({ ...good, spender: "", amount: null, endsAt: null }, NOW)) expect(i.fix).not.toBe("");
  });
});

it("spots a look-alike address", () => {
  const a = "GABCD" + "X".repeat(47) + "WXYZ";
  expect(looksLike(a, "GABCD" + "Q".repeat(47) + "WXYZ")).toBe(true);
  expect(looksLike(a, a)).toBe(false);
  expect(looksLike(a, "GZZZZ" + "X".repeat(47) + "WXYZ")).toBe(false);
});

describe("explaining failures", () => {
  it.each([
    ["HostError: Error(Contract, #7)", "ended"],
    ["HostError: Error(Contract, #8)", "remaining"],
    ["HostError: Error(Auth, InvalidAction)", "stale"],
    ["HostError: Error(WasmVm, InvalidAction)", "refused"],
  ])("%s", (text, code) => expect(explainFailure(text).code).toBe(code));
  // Exact texts returned by testnet RPC on 24 December 2026.
  it.each([
    ["HostError: Error(Contract, #9)", "cleared"],
    ["HostError: Error(Contract, #10)", "funds"],
    ["HostError: Error(Contract, #13)", "trustline"],
    ["HostError: Error(Contract, #7)", "ended"],
  ])("%s while drawing", (text, code) => expect(explainFailure(text, "pull").code).toBe(code));
  it("reads 9 as our own code outside a draw", () => {
    expect(explainFailure("HostError: Error(Contract, #9)", "grant").code).toBe("self");
  });
  it("tells a cancelled signature from a lost connection", () => {
    expect(asProblem(new Error("User rejected the request")).code).toBe("rejected");
    expect(asProblem({ code: -1, message: "User declined access" }).code).toBe("rejected");
    expect(asProblem(new TypeError("Failed to fetch")).code).toBe("offline");
  });
});

describe("reading and checking contract calls", () => {
  const u64 = nativeToScVal(3n, { type: "u64" });
  const i128 = nativeToScVal(5n, { type: "i128" });
  const param = (v: xdr.ScVal) => ({ type: "", value: v.toXdr("base64") });
  const op = (contract: string) => ({
    type: "invoke_host_function",
    transaction_hash: "ab",
    transaction_successful: true,
    created_at: "2026-12-24T00:00:00Z",
    paging_token: "1",
    parameters: [param(nativeToScVal(contract, { type: "address" })), param(xdr.ScVal.scvSymbol("pull")), param(u64), param(i128)],
  });
  it("decodes a draw from Horizon and ignores other contracts and failures", () => {
    expect(decodeCall(op(CONTRACT), CONTRACT)).toMatchObject({ fn: "pull", args: [3n, 5n], hash: "ab" });
    expect(decodeCall(op(OTHER), CONTRACT)).toBeNull();
    expect(decodeCall({ ...op(CONTRACT), transaction_successful: false }, CONTRACT)).toBeNull();
  });

  const invocation = (fn: string, sub: xdr.SorobanAuthorizedInvocation[] = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: (nativeToScVal(CONTRACT, { type: "address" }) as { value: xdr.ScAddress }).value,
          functionName: fn,
          args: [u64, i128],
        }),
      ),
      subInvocations: sub,
    });
  const entry = (root: xdr.SorobanAuthorizedInvocation) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: root,
    });
  const want = { contract: CONTRACT, fn: "pull", args: [u64, i128] };
  it("accepts exactly the authorization on screen", () => {
    expect(() => assertAuthorizes([entry(invocation("pull"))], want)).not.toThrow();
  });
  it("stops if anything else was slipped in", () => {
    for (const bad of [
      [],
      [entry(invocation("stop"))],
      [entry(invocation("pull", [invocation("approve")]))],
      [entry(invocation("pull")), entry(invocation("pull"))],
    ]) {
      expect(() => assertAuthorizes(bad, want)).toThrow("doesn't match");
    }
  });
});
