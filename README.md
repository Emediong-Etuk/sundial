# Sundial

**Stellar approvals that end on the date you picked.**

- Live site: **not published yet**
- Mainnet contract: **not deployed yet**
- Testnet contract: [`CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI`](https://stellar.expert/explorer/testnet/contract/CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI)

## The problem

Stellar's token standard accepts an approval's expiry only as a ledger number. Tools turn "30 days" into 518,400 ledgers by assuming 5 seconds each. Ledger speed is a network setting, and it changes.

| Exactly 518,400 mainnet ledgers | Started (UTC) | Ended (UTC) | Really lasted |
| --- | --- | --- | --- |
| [63,940,046](https://horizon.stellar.org/ledgers/63940046) to [64,458,446](https://horizon.stellar.org/ledgers/64458446) | 13 Aug 2026, 22:29:57 | 16 Sep 2026, 17:00:06 | **33.77 days** |
| [64,458,446](https://horizon.stellar.org/ledgers/64458446) to [64,976,846](https://horizon.stellar.org/ledgers/64976846) | 16 Sep 2026, 17:00:06 | 16 Oct 2026, 17:00:12 | **30.00 days** |

In the first window, a spender could draw for 3 days 18 hours longer than the payer agreed to. At a 2.5-second target, the same number would last 15 days.

**At today's 5.0 seconds, new approvals are on time.** They drifted before September's change, and will again at the next one.

## The solution

One small contract. You approve someone to draw up to an amount of USDC or XLM until a real date. Each draw is checked against the ledger's **timestamp**, so it ends on that date at any ledger speed. The money stays in your wallet until it is drawn. There is no admin and no upgrade path.

```mermaid
flowchart LR
  P[Payer's wallet] -- "1. grant: who, how much, end date" --> C{Sundial contract}
  P -. "same signature: token approval with room to spare" .-> T[Token contract]
  S[Spender] -- "2. pull: amount" --> C
  C -- "before the end date?" --> T
  T -- "3. straight from payer to spender" --> S
```

On a local network closing a ledger every second, a plain "10-minute" approval stopped working after about 2 minutes. Sundial's stopped at 10. [Raw log](evidence/speed-experiment.json).

## For judges

| Question | Where to look |
| --- | --- |
| Does it work? | `npm run verify` rechecks every claim. [`evidence/transactions.json`](evidence/transactions.json) lists every recorded transaction |
| Is it new? | [The problem](#the-problem), and [how it differs](#closest-projects) from the nearest projects |
| Who needs it? | People paying a freelancer, assistant or relative in small draws until a fixed date. Try `/new` |
| Is the code good? | [`lib.rs`](contracts/sundial/src/lib.rs), its [model-based tests](contracts/sundial/src/test_invariants.rs), [`TEST_REPORT.md`](TEST_REPORT.md) and [`SECURITY.md`](SECURITY.md) |

## Try it in 60 seconds, no wallet

1. Open the home page. The two hands show the date promised in August and the date it really ended.
2. Pick any other date from the past year. The page replays it against mainnet history in your browser.
3. Drag the slider to 2.5 seconds.

## Run it locally

You need Node 22.12 or later.

```bash
git clone https://github.com/Emediong-Etuk/sundial && cd sundial && npm install
```

```bash
npm run dev
```

Open http://localhost:3000. The replay works straight away. To make approvals on the testnet contract, start it this way instead:

```bash
NEXT_PUBLIC_NETWORK=testnet npm run dev
```

For the contract you also need [Rust](https://rustup.rs) and Stellar CLI 30.0.1 (`cargo install stellar-cli --version 30.0.1 --locked`):

```bash
cargo test
```

```bash
stellar contract build
```

## Proof of deployment

| | |
| --- | --- |
| Wasm hash | `8d16876cc393a7215bed3d67d1da64bd5f693aed97000fd0604f43442cffccb6` |
| Mainnet | Not deployed yet |
| Testnet deploy | [`dc654934…`](https://stellar.expert/explorer/testnet/tx/dc654934b737f4fccd633e68c1f6b17d02b380ac7b30fd8692a859fd166795d1), ledger 6,422,839 |

## `npm run verify`

Needs no wallet and no keys. It prints PASS or FAIL per line and exits non-zero on any failure. It:

- recomputes both rows of the table above from mainnet
- compares the wasm hash with a local build (skipped if you don't have the Stellar CLI)
- looks up every recorded transaction
- checks that no mainnet draw happened at or after an end date
- checks that the contract itself holds no USDC or XLM

Today it reports two failures, "Mainnet transactions" and "Mainnet contract", because mainnet isn't done.

## Closest projects

| Project | What it does | How Sundial differs |
| --- | --- | --- |
| [Lapse](https://github.com/big14way/lapse) | Lists open approvals with their end dates, and closes them | It can't make a date hold when ledger speed changes. The two work well together |
| Bupkis | Subscriptions on pooled approvals | Same pooling technique, different product |
| Guardrail, OrbitGuard | Spending budgets for software agents | Those manage budgets. Sundial is an ordinary approval that keeps its date |

## Honest limitations

- Unaudited. Caps are 50 USDC or 400 XLM per approval.
- New approvals are not drifting at today's speed.
- 89 days is the longest approval. That holds only while ledgers average 2.5 seconds or slower.
- Dates are exact to one ledger.
- A payer can empty their wallet, so an approval is not a guarantee of payment.
- Only approvals made through Sundial are protected.
- Each approval also tops up storage for the contract itself, by about 0.1 XLM for every day since the last approval. After a quiet spell, the next one costs more.
- We pay network fees only while the fee wallet has funds.
- Two people approving in the same few seconds can clash. The site then asks one of them to sign again.

## Built during the hackathon

Everything in this repository was written for Stellar Hacks: Full Orbit, with AI coding tools. MIT licensed.
