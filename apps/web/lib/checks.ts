import { StrKey } from "@stellar/stellar-sdk";
import { formatAmount } from "./amount";
import { server } from "./contract";
import { looksLike, recentRecipients } from "./history";
import { asset, CAPS, MAX_SECONDS, type Net, type TokenCode } from "./net";
import { formatShort } from "./when";

export interface Issue {
  field: "who" | "amount" | "until";
  /** "stop" blocks signing. "note" is something to know first. */
  level: "stop" | "note";
  text: string;
  fix: string;
}

const stop = (field: Issue["field"], text: string, fix: string): Issue => ({ field, level: "stop", text, fix });
const note = (field: Issue["field"], text: string, fix: string): Issue => ({ field, level: "note", text, fix });

export interface Draft {
  from: string | null;
  spender: string;
  code: TokenCode;
  amount: bigint | null;
  endsAt: number | null;
}

/** Checks that need no network. */
export function checkDraft(d: Draft, now: number): Issue[] {
  const out: Issue[] = [];
  if (!StrKey.isValidEd25519PublicKey(d.spender)) {
    out.push(
      stop(
        "who",
        d.spender.startsWith("M") || d.spender.startsWith("C")
          ? "That isn't a personal wallet address."
          : "That isn't a Stellar address.",
        "Paste their address. It starts with G and has 56 characters.",
      ),
    );
  } else if (d.spender === d.from) {
    out.push(stop("who", "That's your own address.", "Enter the address of the person who will take the money."));
  }
  if (d.amount === null) {
    out.push(stop("amount", "Enter an amount above zero.", "Use numbers only, such as 20 or 12.50."));
  } else if (d.amount > CAPS[d.code]) {
    out.push(stop("amount", `That's over the ${formatAmount(CAPS[d.code])} ${d.code} limit.`, `Enter ${formatAmount(CAPS[d.code])} or less.`));
  }
  // Five minutes at each end, so the date is still valid when the signature lands.
  if (d.endsAt === null) out.push(stop("until", "Pick an end date.", "Choose a day and time."));
  else if (d.endsAt < now + 300) out.push(stop("until", "That time is too soon.", "Pick a time at least five minutes from now."));
  else if (d.endsAt > now + MAX_SECONDS - 300) {
    out.push(stop("until", "That's too far away.", `The latest you can pick is ${formatShort(now + MAX_SECONDS - 86_400)}.`));
  }
  return out;
}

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
    out.push(stop("who", "This wallet isn't active on Stellar yet.", "Ask them to add a little XLM to it first."));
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
    out.push(stop("amount", "Your wallet isn't active on Stellar yet.", "Add some XLM to it first."));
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

