import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { type Net, type TokenCode } from "./net";
import { asset, tokenCode, tokenId } from "./tokens";
import { asProblem, explainFailure, Problem } from "./problem";

export interface Grant {
  id: bigint;
  from: string;
  spender: string;
  token: string;
  code: TokenCode | null;
  amount: bigint;
  remaining: bigint;
  endsAt: number;
  createdAt: number;
  createdLedger: number;
}

export const server = (net: Net) =>
  new rpc.Server(net.rpcUrl, { allowHttp: net.name === "local" });

/** Reads are simulated from this address. It never signs and need not exist. */
const READER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Ledgers kept back from the network maximum, so signing can take a few minutes. */
const LIVE_UNTIL_SLACK = 120;

const addr = (a: string) => Address.fromString(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u64 = (v: bigint | number) => nativeToScVal(BigInt(v), { type: "u64" });
const u32 = (v: number) => nativeToScVal(v, { type: "u32" });

async function read(net: Net, method: string, ...args: xdr.ScVal[]) {
  return readFrom(net, net.contractId, method, ...args);
}

async function readFrom(net: Net, contract: string, method: string, ...args: xdr.ScVal[]) {
  const tx = new TransactionBuilder(new Account(READER, "0"), {
    fee: BASE_FEE,
    networkPassphrase: net.passphrase,
  })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server(net).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw explainFailure(sim.error);
  return scValToNative(sim.result!.retval);
}

export async function getGrant(net: Net, id: bigint): Promise<Grant> {
  return toGrant(net, id, await read(net, "get", u64(id)));
}

function toGrant(net: Net, id: bigint, g: Record<string, never>): Grant {
  return {
    id,
    from: g.from,
    spender: g.spender,
    token: g.token,
    code: tokenCode(net, g.token),
    amount: g.amount,
    remaining: g.remaining,
    endsAt: Number(g.ends_at),
    createdAt: Number(g.created_at),
    createdLedger: g.created_ledger,
  };
}

export const getPoolTotal = async (net: Net, from: string, code: TokenCode): Promise<bigint> =>
  (await read(net, "pool", addr(from), addr(tokenId(net, code)))).total;

/** Reads many approvals straight from contract storage, 200 at a time. Skips any the node has archived. */
export async function listGrants(net: Net, ids: bigint[]): Promise<Grant[]> {
  const contract = Address.fromString(net.contractId).toScAddress();
  const out: Grant[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const batch = ids.slice(i, i + 200);
    const keys = batch.map((id) =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract,
          key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Grant"), u64(id)]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    );
    const { entries } = await server(net).getLedgerEntries(...keys);
    for (const e of entries) {
      if (e.val.type !== "contractData") continue;
      const id = (scValToNative(e.val.value.key) as [string, bigint])[1];
      out.push(toGrant(net, id, scValToNative(e.val.value.val)));
    }
  }
  return out.sort((a, b) => Number(a.id - b.id));
}

/** What the token itself still lets Sundial move for this payer. */
export const getAllowance = (net: Net, from: string, code: TokenCode): Promise<bigint> =>
  readFrom(net, tokenId(net, code), "allowance", addr(from), addr(net.contractId));

export const balanceOf = (net: Net, who: string, code: TokenCode): Promise<bigint> =>
  readFrom(net, tokenId(net, code), "balance", addr(who));

export const getNextId = (net: Net): Promise<bigint> => read(net, "next_id");

/** The longest approval the network allows right now, read from its own settings. */
export async function maxLiveUntil(net: Net): Promise<number> {
  const key = xdr.LedgerKey.configSetting(
    new xdr.LedgerKeyConfigSetting({
      configSettingId: xdr.ConfigSettingId.configSettingStateArchival,
    }),
  );
  const r = await server(net).getLedgerEntries(key);
  const value = r.entries[0]?.val;
  if (value?.type !== "configSetting" || value.value.type !== "configSettingStateArchival") {
    throw new Error("network settings unavailable");
  }
  return r.latestLedger + value.value.value.maxEntryTtl - 1 - LIVE_UNTIL_SLACK;
}

/** One contract call a wallet must authorize, and any calls nested inside it. */
interface Call {
  contract: string;
  fn: string;
  args: xdr.ScVal[];
  nested?: Call[];
}

function invocation(c: Call): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(c.contract).toScAddress(),
        functionName: c.fn,
        args: c.args,
      }),
    ),
    subInvocations: (c.nested ?? []).map(invocation),
  });
}

/**
 * Refuses to go on unless the simulated authorization is exactly the call shown on
 * screen: one entry, paid for by the signer's own transaction, nothing extra nested.
 */
export function assertAuthorizes(auth: xdr.SorobanAuthorizationEntry[], want: Call) {
  const ok =
    auth.length === 1 &&
    auth[0].credentials.type === "sorobanCredentialsSourceAccount" &&
    auth[0].rootInvocation.toXdr("base64") === invocation(want).toXdr("base64");
  if (!ok) {
    throw new Problem(
      "What you'd sign doesn't match what's on screen, so we stopped.",
      "Nothing was sent. Reload the page and try again.",
      "mismatch",
    );
  }
}

async function prepare(net: Net, signer: string, call: Call, needsAuth = true): Promise<Transaction> {
  const s = server(net);
  let account: Account;
  try {
    account = await s.getAccount(signer);
  } catch (e) {
    if (/not found/i.test(String((e as Error)?.message ?? e))) {
      throw new Problem(
        "Your wallet isn't active on Stellar yet.",
        "Send it a little XLM to switch it on, then try again.",
        "inactive",
      );
    }
    throw asProblem(e);
  }
  const tx = new TransactionBuilder(account, {
    fee: "1000",
    networkPassphrase: net.passphrase,
  })
    .addOperation(new Contract(call.contract).call(call.fn, ...call.args))
    .setTimeout(300)
    .build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw explainFailure(sim.error, call.fn);
  if (needsAuth) assertAuthorizes(sim.result?.auth ?? [], call);
  return rpc.assembleTransaction(tx, sim).build();
}

export interface GrantInput {
  from: string;
  spender: string;
  code: TokenCode;
  amount: bigint;
  endsAt: number;
}

/** Builds a grant. The payer's one signature covers the grant and one nested approve. */
export async function prepareGrant(net: Net, g: GrantInput): Promise<Transaction> {
  const [liveUntil, poolTotal] = await Promise.all([
    maxLiveUntil(net),
    getPoolTotal(net, g.from, g.code),
  ]);
  const token = tokenId(net, g.code);
  return prepare(net, g.from, {
    contract: net.contractId,
    fn: "grant",
    args: [addr(g.from), addr(g.spender), addr(token), i128(g.amount), u64(g.endsAt), u32(liveUntil)],
    nested: [
      {
        contract: token,
        fn: "approve",
        args: [addr(g.from), addr(net.contractId), i128(poolTotal + g.amount), u32(liveUntil)],
      },
    ],
  });
}

export const preparePull = (net: Net, spender: string, id: bigint, amount: bigint) =>
  prepare(net, spender, { contract: net.contractId, fn: "pull", args: [u64(id), i128(amount)] });

export const prepareStop = (net: Net, from: string, id: bigint) =>
  prepare(net, from, { contract: net.contractId, fn: "stop", args: [u64(id)] });

/** Anyone can sweep, so there is no authorization to compare. */
export const prepareSweep = (net: Net, who: string, id: bigint) =>
  prepare(net, who, { contract: net.contractId, fn: "sweep", args: [u64(id)] }, false);

/** Zeroes the token permission itself. Only offered when no other approval relies on it. */
export const prepareClear = (net: Net, from: string, code: TokenCode) =>
  prepare(net, from, {
    contract: tokenId(net, code),
    fn: "approve",
    args: [addr(from), addr(net.contractId), i128(0n), u32(0)],
  });

/** A classic transaction that lets a wallet hold USDC. */
export async function prepareTrustline(net: Net, who: string): Promise<Transaction> {
  const account = await server(net).getAccount(who);
  return new TransactionBuilder(account, { fee: "1000", networkPassphrase: net.passphrase })
    .addOperation(Operation.changeTrust({ asset: asset(net, "USDC") }))
    .setTimeout(300)
    .build();
}
