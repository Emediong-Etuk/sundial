# Working on Sundial

- `contracts/sundial/` is the Soroban contract. `pull` is the only path that moves money.
- `apps/web/lib/` is the client. The website, the fee sponsor and every script share it.
- `scripts/` holds verify, deploy, the speed experiment and the testnet run.
- `evidence/` is written by scripts as things happen. Never edit a hash, count or result by hand.

Rules that keep it honest and safe:

1. Expiry is decided by `ledger().timestamp()`. Never by a ledger number.
2. `live_until` stays an argument of `grant`: it is part of what the payer signs.
3. Any contract change alters the wasm hash. Rebuild, then update `wasmHash` in `evidence/deployment.json`.
4. `lib/net.ts`, `lib/ledgers.ts` and `lib/draft.ts` must not import the Stellar SDK. The home page loads them.
5. Never commit a key. Never send a mainnet transaction without the owner's go-ahead.

Before you commit: `npm run typecheck`, `npm test`, `cargo clippy --all-targets -- -D warnings`.
