import { StrKey } from "@stellar/stellar-sdk";
import { formatAmount } from "./amount";
import { server } from "./contract";
import { type Draft, type Issue, note, stop } from "./draft";
import { looksLike, recentRecipients } from "./history";
import type { Net, TokenCode } from "./net";
import { asset } from "./tokens";

/** The full check, including the address's built-in checksum, which catches typing mistakes. */
export const isAddress = (a: string) => StrKey.isValidEd25519PublicKey(a);

/** What an account can hold and spend of a token. Null means the account does not exist. */
export async function holdings(net: Net, who: string, code: TokenCode) {
  const s = server(net);
  let account;
  try {
    account = await s.getAccountEntry(who);
  } catch (e) {
    if (/not found/i.test(String((e as Error)?.message))) return null;
    throw e;
  }
  if (code === "XLM") {
    // Two base reserves plus one per entry owned stay locked at 0.5 XLM each.
    const v1 = account.ext.type === "v1" ? account.ext.value : null;
    const v2 = v1?.ext.type === "v2" ? v1.ext.value : null;
    const entries = 2n + BigInt(account.numSubEntries) + BigInt(v2?.numSponsoring ?? 0) - BigInt(v2?.numSponsored ?? 0);
    const spendable = BigInt(account.balance) - entries * 5_000_000n - BigInt(v1?.liabilities.selling ?? 0);
    return { canHold: true, spendable: spendable > 0n ? spendable : 0n };
  }
  try {
    const line = await s.getTrustline(who, asset(net, code));
    return { canHold: (line.flags & 1) === 1, spendable: BigInt(line.balance) };
  } catch (e) {
    if (/not found/i.test(String((e as Error)?.message))) return { canHold: false, spendable: 0n };
    throw e;
  }
}

/** Checks that read the chain. Run once the draft is otherwise valid. */
export async function checkChain(net: Net, d: Draft & { from: string; amount: bigint }): Promise<Issue[]> {
  const [payer, spender, recent] = await Promise.all([
    holdings(net, d.from, d.code),
    holdings(net, d.spender, d.code),
    recentRecipients(net, d.from).catch(() => null),
  ]);
  const out: Issue[] = [];
  if (!spender) {
    out.push({ ...stop("who", "This wallet isn't active on Stellar yet.", "Ask them to add a little XLM to it first."), inactive: d.spender });
  } else if (!spender.canHold) {
    out.push(note("who", "This wallet can't hold USDC yet.", "You can still approve them. We'll show them a one-click step to turn it on."));
  }
  if (recent) {
    const twin = recent.find((r) => looksLike(r, d.spender));
    if (twin) {
      out.push(
        note(
          "who",
          `This looks like ${twin.slice(0, 5)}…${twin.slice(-4)}, which you've used before, but it's a different address.`,
          "Check every character with the person before you sign.",
        ),
      );
    } else if (!recent.includes(d.spender)) {
      out.push(note("who", "You haven't paid this address recently.", "Check it with the person before you sign."));
    }
  }
  if (!payer) {
    out.push({ ...stop("amount", "Your wallet isn't active on Stellar yet.", "Add some XLM to it first."), inactive: d.from });
  } else if (payer.spendable < d.amount) {
    out.push(
      note(
        "amount",
        `Your wallet has ${formatAmount(payer.spendable)} ${d.code} to spend right now.`,
        "They can only take what's there. Top up, or enter a smaller amount.",
      ),
    );
  }
  return out;
}

