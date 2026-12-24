import { Asset } from "@stellar/stellar-sdk";
import { type Net, type TokenCode, TOKENS } from "./net";

export const asset = (n: Net, code: TokenCode) =>
  code === "XLM" ? Asset.native() : new Asset("USDC", n.usdcIssuer);

/** Token contract addresses are derived from the issuer, never typed in. */
export const tokenId = (n: Net, code: TokenCode) =>
  asset(n, code).contractId(n.passphrase);

export function tokenCode(n: Net, id: string): TokenCode | null {
  return TOKENS.find((c) => tokenId(n, c) === id) ?? null;
}
