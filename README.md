# Sundial

**Stellar approvals that end on the date you picked.**

**Sundial runs on Stellar's test network.** It isn't on mainnet, and no real money has moved through it. The problem it solves is measured on real mainnet history.

- Live site: https://sundial-nine-delta.vercel.app
- Contract, on testnet: [`CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI`](https://stellar.expert/explorer/testnet/contract/CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI)
- [How to run it](#how-to-run) and [verify it on-chain](#verify-it-on-chain)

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

1. Open [the live site](https://sundial-nine-delta.vercel.app). The two hands show the date promised in August and the date it really ended.
2. Pick any other date from the past year. The page replays it against mainnet history in your browser.
3. Drag the slider to 2.5 seconds.

To go further, connect a wallet set to testnet. If it's empty, the approval form gives you free test XLM in one click.

## How to run

You need [Node](https://nodejs.org) 22.12 or later. You don't need Rust, a wallet, any keys or a `.env` file.

**1. Set up**

```bash
git clone https://github.com/Emediong-Etuk/sundial
```

```bash
cd sundial
```

```bash
npm install
```

**2. Start the demo**

```bash
npm run dev
```

Open http://localhost:3000. The first page takes a few seconds to compile. The demo uses the testnet contract above, so you can make approvals with test money.

**3. Check our claims** (optional)

```bash
npm run verify
```

### Environment variables

All optional. The defaults run the full demo. To change one, put it in `apps/web/.env.local`. [`.env.example`](.env.example) has the full list.

| Variable | Default | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_NETWORK` | `testnet` | `testnet` or `mainnet`. We have no mainnet contract yet |
| `NEXT_PUBLIC_CONTRACT_ID` | the contract above | Use your own deployment |
| `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_HORIZON_URL` | Stellar's public servers | Use other servers |
| `SPONSOR_SECRET` | empty | Secret key of an account that pays people's network fees. When empty, they pay their own. Never commit it |

### Tests and contract

```bash
npm test -w apps/web
```

For the contract you also need [Rust](https://rustup.rs) and Stellar CLI 30.0.1 (`cargo install stellar-cli --version 30.0.1 --locked`):

```bash
cargo test
```

```bash
stellar contract build
```

## Verify it on-chain

Everything is on Stellar **testnet**. We made all of these transactions ourselves.

| | |
| --- | --- |
| Contract ID | [`CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI`](https://stellar.expert/explorer/testnet/contract/CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI) |
| Wasm hash | `8d16876cc393a7215bed3d67d1da64bd5f693aed97000fd0604f43442cffccb6` |
| Mainnet | Not deployed. The deploy would cost about 17 XLM |

| What happened | Transaction |
| --- | --- |
| Contract deployed | [`dc654934b737f4fccd633e68c1f6b17d02b380ac7b30fd8692a859fd166795d1`](https://stellar.expert/explorer/testnet/tx/dc654934b737f4fccd633e68c1f6b17d02b380ac7b30fd8692a859fd166795d1) |
| Approval of 5 XLM, signed in Freighter | [`fd7f3db6270aaf764ca9dd3f29751bd491513a139feeaff3f3f99b70f289b79f`](https://stellar.expert/explorer/testnet/tx/fd7f3db6270aaf764ca9dd3f29751bd491513a139feeaff3f3f99b70f289b79f) |
| Draw of 2 XLM from it | [`5f5a37f88c9579c5fe4d7af4cfda1aee2648047557c4bb5170df2c1a524a5770`](https://stellar.expert/explorer/testnet/tx/5f5a37f88c9579c5fe4d7af4cfda1aee2648047557c4bb5170df2c1a524a5770) |
| The payer ends it early, in the same wallet | [`72c1d62d2c3956385c833fec3c0d06354a6f770029e284b8ea1ab62c60d411a9`](https://stellar.expert/explorer/testnet/tx/72c1d62d2c3956385c833fec3c0d06354a6f770029e284b8ea1ab62c60d411a9) |
| Approval of 20 XLM, open until 28 February 2027 | [`cc44a9a10f97a75c4ae8de6c80f431265377b4b62e1b7620ed1ec3bb38a2da79`](https://stellar.expert/explorer/testnet/tx/cc44a9a10f97a75c4ae8de6c80f431265377b4b62e1b7620ed1ec3bb38a2da79) |
| Draw of 5 XLM from it | [`21d475169042b66b8e7333a37358bd9292ce4ae544282fbf5b913f879fd68142`](https://stellar.expert/explorer/testnet/tx/21d475169042b66b8e7333a37358bd9292ce4ae544282fbf5b913f879fd68142) |

All recorded transactions are in [`evidence/transactions.json`](evidence/transactions.json). `npm run verify` checks every one.

## `npm run verify`

Needs no wallet and no keys. It prints PASS or FAIL per line and exits non-zero on any failure. It:

- recomputes both rows of the table above from mainnet
- compares the wasm hash with a local build (skipped if you don't have the Stellar CLI)
- looks up every recorded transaction
- compares the deployed code with the source build
- checks every approval on the contract, and that no draw happened at or after an end date
- checks that the contract itself holds no USDC or XLM

It should end with `All checks passed.` It also prints a note that Sundial isn't on mainnet. If Stellar has reset testnet since, the testnet checks say SKIP instead.

## Closest projects

| Project | What it does | How Sundial differs |
| --- | --- | --- |
| [Lapse](https://github.com/big14way/lapse) | Lists open approvals with their end dates, and closes them | It can't make a date hold when ledger speed changes. The two work well together |
| Bupkis | Subscriptions on pooled approvals | Same pooling technique, different product |
| Guardrail, OrbitGuard | Spending budgets for software agents | Those manage budgets. Sundial is an ordinary approval that keeps its date |

## How it was built

The commit history shows the order. The contract came first, and the website was built on top of it.

**1. The contract.** The main decision was which clock to trust. The token's own approval still needs a ledger number, so [`lib.rs`](contracts/sundial/src/lib.rs) asks for one with room to spare: enough to last even if ledgers average 2.5 seconds. The real end date is stored separately and checked against the ledger's timestamp on every draw.

**2. One allowance, many approvals.** A Stellar token keeps a single allowance per payer and spender, and a new one overwrites the old. To Sundial's contract, every approval from one payer looks like the same allowance. So it tracks a running total per payer and token, and asks the token for that total each time.

**3. Testing against a second version.** Before any website work, we wrote a simple model of the rules in plain Rust. The tests run 10,000 random sequences of approvals, draws, early stops and clock changes, and the contract has to agree with the model at every step.

**4. Shared client code.** The helpers in [`apps/web/lib/`](apps/web/lib) handle money, dates, ledger history and contract calls. The website, the fee sponsor and the scripts all use them, so the testnet run exercises the same code people use on the site.

**5. The website.** The home page came first, with its replay dial and what-if slider, then the wallet and approval pages. The Stellar SDK is a large download, so the home page doesn't wait for it.

**6. Real networks.** Running on testnet showed problems that local tests had missed, such as bare error codes with no explanation. Each one, and its fix, is in [`TEST_REPORT.md`](TEST_REPORT.md). The scripts save every transaction to [`evidence/`](evidence), which the Proof page and `npm run verify` read.

## Honest limitations

- Testnet only. No real money has moved through Sundial, so nothing here shows how it behaves with real funds.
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
