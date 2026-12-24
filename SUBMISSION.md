# Submission text

Square brackets still need filling in. Delete anything that isn't true on the day.

**Name:** Sundial

**Tagline:** Stellar approvals that end on the date you picked.

**Description**

On Stellar, a "30-day" spending approval is stored as 518,400 ledgers, not as a date. Ledger speed is a network setting, and it changed on 16 September. The same number lasted 33.77 days just before that upgrade and 30.00 days after it. At the 2.5-second target, it would last 15.

Sundial is a small Soroban contract, live on testnet, that makes the date hold. You approve someone to draw up to a set amount of USDC or XLM until a real date. Every draw is checked against the ledger's timestamp, so the approval ends on time at any ledger speed. Funds stay in the payer's wallet until they are drawn. There is no admin and no upgrade path.

**Try it without a wallet:** replay any approval from the past year against real mainnet history at https://sundial-nine-delta.vercel.app.

**Check it yourself:** `npm run verify` recomputes the ledger claims, checks every recorded transaction and compares the deployed code with the source.

**Verify on-chain (Stellar testnet)**

- Contract: `CCY77G2M57PQ2TZIR4P5ICUGVKSTNQKFZGC353LZCWYGNILPGU5MADXI`
- Approval of 5 XLM, signed in a real browser wallet: `fd7f3db6270aaf764ca9dd3f29751bd491513a139feeaff3f3f99b70f289b79f`
- Draw of 2 XLM from it: `5f5a37f88c9579c5fe4d7af4cfda1aee2648047557c4bb5170df2c1a524a5770`
- The payer ends it early, in the same wallet: `72c1d62d2c3956385c833fec3c0d06354a6f770029e284b8ea1ab62c60d411a9`
- Approval of 20 XLM, open until 28 February 2027: `cc44a9a10f97a75c4ae8de6c80f431265377b4b62e1b7620ed1ec3bb38a2da79`
- Draw of 5 XLM from it: `21d475169042b66b8e7333a37358bd9292ce4ae544282fbf5b913f879fd68142`

**Run it:** `npm install`, then `npm run dev`. No keys or setup needed. Steps are under "How to run" in the README.

Used by [number] people outside the team.

**Limits:** testnet only, unaudited, capped at 50 USDC or 400 XLM per approval, 89 days maximum. At today's 5.0-second speed, new approvals are on time. Sundial protects against the next change.

**Built with:** Soroban SDK 30, Stellar CLI, JavaScript SDK, Stellar Wallets Kit, Horizon, Stellar RPC

**Links:** https://github.com/Emediong-Etuk/sundial, https://sundial-nine-delta.vercel.app, [pitch video], [technical video]
