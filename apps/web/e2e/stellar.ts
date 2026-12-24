/**
 * A tiny in-memory Stellar, answered from Playwright's network layer. It speaks real XDR,
 * so the site's own client code runs unchanged. It is only as strict as these tests need:
 * the contract's real behaviour is covered by the Rust tests and the testnet run.
 */
import {
  Address, Keypair, nativeToScVal, scValToNative, type Transaction, TransactionBuilder, xdr,
} from "@stellar/stellar-sdk";
import type { Page } from "@playwright/test";
import { EXAMPLE, EXAMPLE_AFTER } from "../lib/ledgers";
import { FRIENDBOT, MAINNET_HORIZON, makeNet } from "../lib/net";
import { asset, tokenId } from "../lib/tokens";

export const CONTRACT = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
const net = makeNet("testnet", CONTRACT);
const now = () => Math.floor(Date.now() / 1000);
const b64 = (v: { toXdr(f: "base64"): string }) => v.toXdr("base64");
/** Exactly 5 seconds a ledger since the last published window. */
const LATEST = { seq: EXAMPLE_AFTER.endLedger + Math.floor((now() - EXAMPLE_AFTER.endedAt) / 5), at: now() };

/** Ledger times that agree with the published windows, straight lines in between. */
const KNOWN: [number, number][] = [
  [60_000_000, EXAMPLE.start.closedAt - 3_940_046 * 5.6],
  [EXAMPLE.start.sequence, EXAMPLE.start.closedAt],
  [EXAMPLE.endLedger, EXAMPLE.endedAt],
  [EXAMPLE_AFTER.endLedger, EXAMPLE_AFTER.endedAt],
  [LATEST.seq, LATEST.at],
];
function closeTime(seq: number) {
  const i = Math.max(1, KNOWN.findIndex(([s]) => s >= seq));
  const [[s0, t0], [s1, t1]] = [KNOWN[i - 1], KNOWN[i]];
  return Math.floor(t0 + ((t1 - t0) * (seq - s0)) / (s1 - s0));
}

export interface MockGrant {
  from: string; spender: string; code: "USDC" | "XLM"; amount: bigint; remaining: bigint; endsAt: number; createdAt: number;
}

export class FakeStellar {
  payer = Keypair.random();
  spender = Keypair.random();
  grants: MockGrant[] = [];
  noTrustline = new Set<string>();
  /** Accounts that don't exist yet. */
  inactive = new Set<string>();
  balance = 1_000_000_000n;
  down = { rpc: false, horizon: false };
  delay = 0;
  /** Fail this many submissions the way a race does. */
  races = 0;
  sent: string[] = [];
  private calls: { who: string; hash: string; at: number; params: xdr.ScVal[] }[] = [];
  private results = new Map<string, { envelope: string; value: xdr.ScVal; ok: boolean }>();

  constructor() {
    const t = now();
    this.grants.push({ from: this.payer.publicKey(), spender: this.spender.publicKey(), code: "USDC", amount: 200_000_000n, remaining: 200_000_000n, endsAt: t + 6 * 86_400 + 5 * 3600 + 1800, createdAt: t - 86_400 });
  }

  async attach(page: Page, wallet?: Keypair) {
    // The replay reads mainnet, everything else testnet. One history serves both here.
    for (const horizon of [MAINNET_HORIZON, net.horizonUrl]) await page.route(`${horizon}/**`, async (r) => {
      if (this.down.horizon) return r.abort();
      if (this.delay) await new Promise((d) => setTimeout(d, this.delay));
      const u = new URL(r.request().url());
      const m = /^\/ledgers\/(\d+)$/.exec(u.pathname);
      const cors = { "access-control-allow-origin": "*" };
      if (u.pathname === "/") return r.fulfill({ headers: cors, json: { history_elder_ledger: 61_000_000, history_latest_ledger: LATEST.seq } });
      if (m) return r.fulfill({ headers: cors, json: { sequence: Number(m[1]), closed_at: new Date(closeTime(Number(m[1])) * 1000).toISOString() } });
      const who = u.pathname.split("/")[2];
      return r.fulfill({ headers: cors, json: { _embedded: { records: this.calls.filter((c) => c.who === who).reverse().map((c) => ({
        type: "invoke_host_function", transaction_hash: c.hash, transaction_successful: true, created_at: new Date(c.at * 1000).toISOString(), paging_token: "1",
        parameters: c.params.map((p) => ({ type: "", value: b64(p) })),
      })) } } });
    });
    await page.route(`${net.rpcUrl}/**`, async (r) => {
      if (this.down.rpc) return r.abort();
      if (this.delay) await new Promise((d) => setTimeout(d, this.delay));
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers });
      const { id, method, params } = r.request().postDataJSON();
      return r.fulfill({ headers, json: { jsonrpc: "2.0", id, result: this.rpc(method, params) } });
    });
    await page.route(`${FRIENDBOT}/**`, (r) => {
      this.inactive.delete(new URL(r.request().url()).searchParams.get("addr")!);
      return r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { successful: true } });
    });
    // No sponsor in these tests, so the site pays from the wallet, as it does when ours is empty.
    await page.route("**/api/sponsor", (r) => r.fulfill({ status: 503, json: { code: "sponsor_off", message: "off" } }));
    if (wallet) await this.connect(page, wallet);
  }

  /** Puts a working Rabet-shaped wallet in the page, already chosen on a past visit. */
  async connect(page: Page, k: Keypair) {
    await page.exposeFunction("fakeSign", (envelope: string) => {
      const tx = TransactionBuilder.fromXDR(envelope, net.passphrase);
      tx.sign(k);
      return tx.toXDR();
    });
    await page.addInitScript((address) => {
      localStorage.setItem("sundial.wallet", JSON.stringify({ id: "rabet", address }));
      Object.assign(window, {
        rabet: {
          connect: async () => ({ publicKey: address }),
          sign: async (envelope: string) => {
            if ((window as never as { refuse?: boolean }).refuse) throw new Error("User rejected the request");
            return { xdr: await (window as never as { fakeSign(x: string): Promise<string> }).fakeSign(envelope) };
          },
        },
      });
    }, k.publicKey());
  }

  private rpc(method: string, p: Record<string, never>): unknown {
    switch (method) {
      case "getLedgerEntries":
        return { latestLedger: LATEST.seq, entries: (p.keys as string[]).map((k) => this.entry(k)).filter(Boolean) };
      case "simulateTransaction":
        return this.simulate(p.transaction);
      case "sendTransaction": {
        const tx = TransactionBuilder.fromXDR(p.transaction, net.passphrase) as Transaction;
        const hash = Buffer.from(tx.hash()).toString("hex");
        const ok = this.races-- <= 0;
        this.sent.push(hash);
        this.results.set(hash, { envelope: p.transaction, ok, value: ok ? this.apply(tx, hash) : xdr.ScVal.scvVoid() });
        return { status: "PENDING", hash, latestLedger: LATEST.seq, latestLedgerCloseTime: String(LATEST.at) };
      }
      case "getTransaction": {
        const r = this.results.get(p.hash);
        if (!r) return { status: "NOT_FOUND", latestLedger: LATEST.seq };
        return {
          status: r.ok ? "SUCCESS" : "FAILED", ledger: LATEST.seq, createdAt: String(now()), applicationOrder: 1, feeBump: false, envelopeXdr: r.envelope, latestLedger: LATEST.seq,
          resultXdr: b64(new xdr.TransactionResult({ feeCharged: 100n, result: r.ok ? xdr.TransactionResultResult.txSuccess([]) : xdr.TransactionResultResult.txFailed([]), ext: xdr.TransactionResultExt.v0() })),
          resultMetaXdr: b64(xdr.TransactionMeta.v3(new xdr.TransactionMetaV3({
            ext: xdr.ExtensionPoint.v0(), txChangesBefore: [], operations: [], txChangesAfter: [],
            sorobanMeta: new xdr.SorobanTransactionMeta({ ext: xdr.SorobanTransactionMetaExt.v0(), events: [], returnValue: r.value, diagnosticEvents: [] }),
          }))),
        };
      }
      default:
        throw new Error(`mock has no ${method}`);
    }
  }

  private entry(key: string) {
    const k = xdr.LedgerKey.fromXdr(key, "base64");
    const out = (v: xdr.LedgerEntryData) => ({ key, xdr: b64(v), lastModifiedLedgerSeq: 1 });
    if (k.type === "account") {
      if (this.inactive.has(Address.fromScAddress(xdr.ScAddress.scAddressTypeAccount(k.value.accountId)).toString())) return null;
      return out(xdr.LedgerEntryData.account(new xdr.AccountEntry({
        accountId: k.value.accountId, balance: this.balance, seqNum: 5n, numSubEntries: 1, inflationDest: null, flags: 0, homeDomain: "", thresholds: new Uint8Array([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0(),
      })));
    }
    if (k.type === "trustline") {
      if (this.noTrustline.has(Address.fromScAddress(xdr.ScAddress.scAddressTypeAccount(k.value.accountId)).toString())) return null;
      return out(xdr.LedgerEntryData.trustline(new xdr.TrustLineEntry({
        accountId: k.value.accountId, asset: asset(net, "USDC").toTrustLineXDRObject(), balance: this.balance, limit: 9_000_000_000_000n, flags: 1, ext: xdr.TrustLineEntryExt.v0(),
      })));
    }
    if (k.type === "configSetting") {
      return out(xdr.LedgerEntryData.configSetting(xdr.ConfigSettingEntry.configSettingStateArchival(new xdr.StateArchivalSettings({
        maxEntryTtl: 3_110_400, minTemporaryTtl: 17_280, minPersistentTtl: 2_073_600, persistentRentRateDenominator: 1n, tempRentRateDenominator: 1n, maxEntriesToArchive: 1, liveSorobanStateSizeWindowSampleSize: 1, liveSorobanStateSizeWindowSamplePeriod: 1, evictionScanSize: 1, startingEvictionScanLevel: 1,
      }))));
    }
    if (k.type === "contractData") {
      const id = (scValToNative(k.value.key) as [string, bigint])[1];
      const g = this.grants[Number(id) - 1];
      return g && out(xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.v0(), contract: k.value.contract, key: k.value.key, durability: k.value.durability, val: grantVal(g) })));
    }
    return null;
  }

  private simulate(envelope: string) {
    const tx = TransactionBuilder.fromXDR(envelope, net.passphrase) as Transaction;
    const { target, fn, args, raw } = decode(tx);
    const fail = (error: string) => ({ latestLedger: LATEST.seq, error, events: [] });
    const g = fn === "get" || fn === "pull" || fn === "stop" || fn === "sweep" ? this.grants[Number(args[0]) - 1] : null;
    if (g === undefined) return fail("HostError: Error(Contract, #6)");
    if (fn === "pull" && g && now() >= g.endsAt) return fail("HostError: Error(Contract, #7)");
    if (fn === "pull" && g && (args[1] as bigint) > this.balance) return fail("HostError: Error(Contract, #10)");
    let value: xdr.ScVal = xdr.ScVal.scvVoid();
    if (fn === "get") value = grantVal(g!);
    if (fn === "pool") value = nativeToScVal({ live_until: 1, total: this.pool(String(args[0]), String(args[1])) }, { type: { live_until: ["symbol", "u32"], total: ["symbol", "i128"] } });
    if (fn === "allowance") value = nativeToScVal(this.pool(String(args[0]), target), { type: "i128" });
    if (fn === "next_id") value = nativeToScVal(BigInt(this.grants.length + 1), { type: "u64" });
    if (fn === "grant") value = nativeToScVal(BigInt(this.grants.length + 1), { type: "u64" });
    const call = (contract: string, name: string, a: xdr.ScVal[], sub: xdr.SorobanAuthorizedInvocation[] = []) =>
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: name, args: a })),
        subInvocations: sub,
      });
    const nested = fn === "grant" ? [call(String(args[2]), "approve", [raw[0], Address.fromString(CONTRACT).toScVal(), nativeToScVal(this.pool(String(args[0]), String(args[2])) + (args[3] as bigint), { type: "i128" }), raw[5]])] : [];
    const auth = ["grant", "pull", "stop", "approve"].includes(fn)
      ? [b64(new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: call(target, fn, raw, nested) }))]
      : [];
    const data = new xdr.SorobanTransactionData({ ext: xdr.SorobanTransactionDataExt.v0(), resources: new xdr.SorobanResources({ footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }), instructions: 1, diskReadBytes: 1, writeBytes: 1 }), resourceFee: 100n });
    return { latestLedger: LATEST.seq, minResourceFee: "100", events: [], transactionData: b64(data), results: [{ auth, xdr: b64(value) }] };
  }

  private pool(from: string, token: string) {
    return this.grants.filter((g) => g.from === from && tokenId(net, g.code) === token).reduce((s, g) => s + g.remaining, 0n);
  }

  private apply(tx: Transaction, hash: string): xdr.ScVal {
    if (tx.operations[0].type === "changeTrust") {
      this.noTrustline.delete(tx.source);
      return xdr.ScVal.scvVoid();
    }
    const { target, fn, args, raw } = decode(tx);
    this.calls.push({ who: tx.source, hash, at: now(), params: [Address.fromString(target).toScVal(), xdr.ScVal.scvSymbol(fn), ...raw] });
    if (fn === "grant") {
      this.grants.push({ from: String(args[0]), spender: String(args[1]), code: String(args[2]) === tokenId(net, "USDC") ? "USDC" : "XLM", amount: args[3] as bigint, remaining: args[3] as bigint, endsAt: Number(args[4]), createdAt: now() });
      return nativeToScVal(BigInt(this.grants.length), { type: "u64" });
    }
    const g = this.grants[Number(args[0]) - 1];
    if (fn === "pull") g.remaining -= args[1] as bigint;
    if (fn === "stop" || fn === "sweep") g.remaining = 0n;
    return nativeToScVal(g?.remaining ?? 0n, { type: "i128" });
  }
}

function decode(tx: Transaction) {
  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") throw new Error("mock: not a call");
  const c = op.func.value;
  return { target: Address.fromScAddress(c.contractAddress).toString(), fn: String(c.functionName), raw: c.args, args: c.args.map(scValToNative) };
}

function grantVal(g: MockGrant): xdr.ScVal {
  const u64 = ["symbol", "u64"] as [string, string];
  const i128 = ["symbol", "i128"] as [string, string];
  const address = ["symbol", "address"] as [string, string];
  return nativeToScVal(
    { amount: g.amount, created_at: BigInt(g.createdAt), created_ledger: LATEST.seq - Math.round((LATEST.at - g.createdAt) / 5), ends_at: BigInt(g.endsAt), from: g.from, remaining: g.remaining, spender: g.spender, token: tokenId(net, g.code) },
    { type: { amount: i128, created_at: u64, created_ledger: ["symbol", "u32"], ends_at: u64, from: address, remaining: i128, spender: address, token: address } as never },
  );
}

