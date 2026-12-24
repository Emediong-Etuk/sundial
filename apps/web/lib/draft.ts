import { formatAmount } from "./amount";
import { CAPS, MAX_SECONDS, type TokenCode } from "./net";
import { formatShort } from "./when";

export interface Issue {
  field: "who" | "amount" | "until";
  /** "stop" blocks signing. "note" is something to know first. */
  level: "stop" | "note";
  text: string;
  fix: string;
  /** An address that doesn't exist yet. On the test network we can create it. */
  inactive?: string;
}

export const stop = (field: Issue["field"], text: string, fix: string): Issue => ({ field, level: "stop", text, fix });
export const note = (field: Issue["field"], text: string, fix: string): Issue => ({ field, level: "note", text, fix });

export interface Draft {
  from: string | null;
  spender: string;
  code: TokenCode;
  amount: bigint | null;
  endsAt: number | null;
}

/** The right shape for an account address. The SDK adds the checksum once it has loaded. */
export const looksValid = (a: string) => /^G[A-Z2-7]{55}$/.test(a);

/** Checks that need no network. */
export function checkDraft(d: Draft, now: number, isAddress: (a: string) => boolean = looksValid): Issue[] {
  const out: Issue[] = [];
  if (!isAddress(d.spender)) {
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

