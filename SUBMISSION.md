# DoraHacks entry

Fill in the form from top to bottom.

**Logo:** `docs/logo.png`

**Name of your Build:** Sundial

**Brief description:** Stellar approvals that end on the date you picked.

**Tags:** Stellar, Soroban, Payments, DeFi, Security

**Project URL and Website:** https://sundial-nine-delta.vercel.app

**GitHub Repo:** https://github.com/Emediong-Etuk/sundial

**Description:** paste everything below the line. Add `docs/home.png` under the first paragraph.

---

## The problem

On Stellar, a "30-day" spending approval is stored as 518,400 ledgers, not as a date. Ledger speed is a network setting, and it changed on 16 September 2026. The same number lasted **33.77 days** just before that upgrade and **30.00 days** after it. At the 2.5-second target, it would last 15.

Someone approved for 30 days in August could have drawn for 3 days 18 hours longer than the payer agreed to.

## How it works

Sundial is one small Soroban contract, live on testnet. You approve someone to draw up to a set amount of USDC or XLM until a real date. Every draw is checked against the ledger's timestamp, so the approval ends on time at any ledger speed.

The money stays in the payer's wallet until it is drawn, then goes straight to the spender. There is no admin and no upgrade path.

On a local network closing a ledger every second, a plain 10-minute approval stopped working after about 2 minutes. Sundial's stopped at 10.

## Key features

- **Replay, no wallet needed:** pick a date from the past year and see when a normal 30-day approval would really have ended, using mainnet history.
- **Approve:** choose who, how much, and an end date.
- **Take:** the person you chose draws what they need, up to the limit.
- **End now:** the payer can stop it early.
- **Proof page:** the contract, its transactions, the tests and the limits in one place.

## Tech stack

Rust and Soroban SDK 30, Stellar CLI, Stellar JavaScript SDK, Stellar Wallets Kit, Stellar RPC, Horizon, Next.js, React and TypeScript.

## Verify it on-chain (Stellar testnet)

- Contract: `CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI`
- Approval of 5 XLM, signed in Freighter: `fd7f3db6270aaf764ca9dd3f29751bd491513a139feeaff3f3f99b70f289b79f`
- Draw of 2 XLM from it: `5f5a37f88c9579c5fe4d7af4cfda1aee2648047557c4bb5170df2c1a524a5770`
- The payer ends it early, in the same wallet: `72c1d62d2c3956385c833fec3c0d06354a6f770029e284b8ea1ab62c60d411a9`
- Approval of 20 XLM, open until 28 February 2027: `cc44a9a10f97a75c4ae8de6c80f431265377b4b62e1b7620ed1ec3bb38a2da79`
- Draw of 5 XLM from it: `21d475169042b66b8e7333a37358bd9292ce4ae544282fbf5b913f879fd68142`

We made all of these transactions ourselves.

## How to run

You need Node 22.12 or later. No keys, wallet or `.env` file.

1. `git clone https://github.com/Emediong-Etuk/sundial`
2. `cd sundial`
3. `npm install`
4. `npm run dev`, then open http://localhost:3000

`npm run verify` rechecks our claims, every recorded transaction and the deployed code. The README has the optional environment variables.

## Limits

Testnet only and unaudited. Capped at 50 USDC or 400 XLM per approval, 89 days maximum. At today's 5.0-second speed, new approvals are already on time. Sundial protects against the next change.

Built during the hackathon with AI coding tools. MIT licensed.
