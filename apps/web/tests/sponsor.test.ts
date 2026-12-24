import { Address, Contract, Keypair, nativeToScVal, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkBudget, DEFAULT_LIMITS, RateLimiter, validateInner } from "@/lib/sponsor";
import { CONTRACT, net, NOW, OTHER, payment, signed } from "./helpers";

const who = Keypair.random();
const check = (raw: unknown) => validateInner(raw, net, DEFAULT_LIMITS, NOW);
const call = new Contract(CONTRACT).call("pull", nativeToScVal(1n, { type: "u64" }), nativeToScVal(5n, { type: "i128" }));

describe("what the sponsor will pay for", () => {
  it.each(["grant", "pull", "stop", "sweep"])("accepts %s on our contract", (fn) => {
    expect(check(signed(who, { fn }).toXDR()).source).toBe(who.publicKey());
  });

  it.each([
    ["another contract", signed(who, { contract: OTHER })],
    ["another function", signed(who, { fn: "approve" })],
    ["an extra operation", signed(who, { ops: [call, payment(Keypair.random().publicKey())] })],
    ["the same call twice", signed(who, { ops: [call, call] })],
    ["a payment", signed(who, { ops: [payment(Keypair.random().publicKey())] })],
    ["a huge fee", signed(who, { fee: "10000001" })],
    ["an expired transaction", signed(who, { maxTime: NOW - 1 })],
    ["one with no expiry", signed(who, { maxTime: 0 })],
    ["one that stays valid for a day", signed(who, { maxTime: NOW + 86_400 })],
  ])("refuses %s", (_, tx) => {
    expect(() => check(tx.toXDR())).toThrowError(expect.objectContaining({ code: "sponsor_invalid" }));
  });

  it("refuses a signature from someone else, or for another network", () => {
    const forged = signed(who, { signer: Keypair.random() });
    const testnet = signed(who, { passphrase: "Test SDF Network ; September 2015" });
    for (const tx of [forged, testnet]) {
      expect(() => check(tx.toXDR())).toThrowError(expect.objectContaining({ code: "sponsor_unsupported" }));
    }
  });

  it("refuses an operation that acts for another account", () => {
    const op = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(CONTRACT).toScAddress(),
          functionName: "stop",
          args: [nativeToScVal(1n, { type: "u64" })],
        }),
      ),
      auth: [],
      source: Keypair.random().publicKey(),
    });
    expect(() => check(signed(who, { ops: [op] }).toXDR())).toThrow("different source");
  });

  it("refuses a transaction that is already fee-bumped", () => {
    const bump = TransactionBuilder.buildFeeBumpTransaction(who, "2000", signed(who), net.passphrase);
    expect(() => check(bump.toXDR())).toThrow("already has a fee payer");
  });

  it.each([["nothing", undefined], ["a number", 7], ["nonsense", "AAAA"], ["something enormous", "A".repeat(20_000)]])(
    "refuses %s",
    (_, raw) => {
      expect(() => check(raw)).toThrowError(expect.objectContaining({ code: "sponsor_invalid" }));
    },
  );
});

describe("spending limits read from the chain", () => {
  const sponsor = Keypair.random().publicKey();
  const wallet = who.publicKey();
  const rec = (fee: string, source = "other", ago = 60) => ({
    created_at: new Date((NOW - ago) * 1000).toISOString(),
    fee_account: sponsor,
    fee_charged: fee,
    source_account: source,
  });
  const budget = (records: ReturnType<typeof rec>[], fee = 1n, pending: { wallet: string; fee: bigint }[] = []) => () =>
    checkBudget(records, sponsor, wallet, fee, DEFAULT_LIMITS, NOW, pending);

  it("stops at the daily ceiling, counting what is still in flight", () => {
    expect(budget([rec("199999999")])).not.toThrow();
    expect(budget([rec("200000000")])).toThrow("all the fees we can today");
    expect(budget([rec("100000000")], 1n, [{ wallet: "x", fee: 100_000_000n }])).toThrow("today");
  });
  it("forgets yesterday, and transactions the sponsor did not pay for", () => {
    expect(budget([rec("200000000", "other", 86_401)])).not.toThrow();
    expect(budget([{ ...rec("200000000"), fee_account: "someone" }])).not.toThrow();
  });
  it("stops at the per-wallet limit", () => {
    const mine = Array.from({ length: 20 }, () => rec("1", wallet));
    expect(budget(mine.slice(1))).not.toThrow();
    expect(budget(mine)).toThrow("for this wallet today");
  });
});

it("limits requests per address and recovers after the window", () => {
  const r = new RateLimiter(2, 600);
  expect([r.allow("a", NOW), r.allow("a", NOW), r.allow("a", NOW), r.allow("b", NOW)]).toEqual([true, true, false, true]);
  expect(r.allow("a", NOW + 601)).toBe(true);
});
