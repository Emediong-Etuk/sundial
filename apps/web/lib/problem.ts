/** An error written for the person using the site: what happened, and what to do. */
export class Problem extends Error {
  constructor(
    message: string,
    readonly fix: string,
    readonly code: string = "problem",
  ) {
    super(message);
  }
}

/** The contract's error codes, in plain words. */
const CONTRACT: Record<number, [string, string, string]> = {
  1: ["That token isn't supported.", "Choose USDC or XLM.", "token"],
  2: ["The amount has to be more than zero.", "Enter an amount.", "amount"],
  3: ["That is over the limit for one approval.", "Enter 50 USDC or 400 XLM at most.", "cap"],
  4: ["That end date won't work.", "Pick a date in the future, at most 89 days away.", "date"],
  5: ["The network moved on while you were deciding.", "Try again.", "stale"],
  6: ["There is no approval with that number.", "Check the link you were sent.", "missing"],
  7: ["This approval has ended.", "Ask the payer to make a new one.", "ended"],
  8: ["That is more than what is left.", "Take a smaller amount.", "remaining"],
  9: ["You can't approve yourself.", "Enter someone else's address.", "self"],
};

export function contractErrorCode(text: string): number | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * Codes from Stellar's token contract, which reach us when a draw moves money.
 * RPC servers report the bare number, and 9 means something else in our own contract.
 */
const TOKEN: Record<number, [string, string, string]> = {
  9: ["The payer has cleared Sundial's permission in their wallet.", "Ask them to make a new approval.", "cleared"],
  10: ["The payer's wallet doesn't have enough right now.", "Take a smaller amount, or ask them to top up.", "funds"],
  13: ["One of these two wallets can't hold USDC yet.", "Turn on USDC in yours. If it's already on, ask the payer to check theirs.", "trustline"],
};

/** Turns a failed simulation of `fn` into a Problem. */
export function explainFailure(text: string, fn = ""): Problem {
  const code = contractErrorCode(text);
  if (fn === "pull" && code !== null && TOKEN[code]) return new Problem(...TOKEN[code]);
  if (code !== null && CONTRACT[code]) return new Problem(...CONTRACT[code]);
  if (/Error\(Auth|Error\(Storage/.test(text)) {
    return new Problem("The network moved on while you were deciding.", "Try again.", "stale");
  }
  return new Problem("The network refused this.", "Wait a minute and try again.", "refused");
}

/** Any thrown value as a Problem, so the UI always has something useful to show. */
export function asProblem(e: unknown): Problem {
  if (e instanceof Problem) return e;
  const text = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : String(e);
  if (/reject|declin|denied|cancel|closed/i.test(text)) {
    return new Problem("You cancelled in your wallet.", "Nothing was sent. Try again when you're ready.", "rejected");
  }
  if (/fetch|network|timeout|timed out|abort|load failed|answered 5|answered 429/i.test(text)) {
    return new Problem("We can't reach Stellar right now.", "Check your connection and try again.", "offline");
  }
  return new Problem("Something went wrong.", "Try again. If it keeps happening, reload the page.", "unknown");
}
