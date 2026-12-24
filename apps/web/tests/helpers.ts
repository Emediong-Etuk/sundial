import {
  Account,
  Asset,
  Contract,
  type Keypair,
  nativeToScVal,
  Operation,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { makeNet, type Net } from "@/lib/net";

/** Any valid contract address will do for tests that never reach a network. */
export const CONTRACT = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
export const OTHER = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
export const net: Net = makeNet("mainnet", CONTRACT);
export const NOW = 1_798_000_000;

export function signed(
  who: Keypair,
  opts: {
    contract?: string;
    fn?: string;
    ops?: xdr.Operation[];
    fee?: string;
    passphrase?: string;
    maxTime?: number;
    signer?: Keypair;
  } = {},
) {
  const call = new Contract(opts.contract ?? CONTRACT).call(
    opts.fn ?? "pull",
    nativeToScVal(1n, { type: "u64" }),
    nativeToScVal(5n, { type: "i128" }),
  );
  const b = new TransactionBuilder(new Account(who.publicKey(), "7"), {
    fee: opts.fee ?? "1000",
    networkPassphrase: opts.passphrase ?? net.passphrase,
    timebounds: { minTime: 0, maxTime: opts.maxTime ?? NOW + 300 },
  });
  for (const op of opts.ops ?? [call]) b.addOperation(op);
  const tx = b.build();
  tx.sign(opts.signer ?? who);
  return tx;
}

export const payment = (to: string) =>
  Operation.payment({ destination: to, asset: Asset.native(), amount: "1" });
