# Security

**Nobody has audited Sundial.** Caps are low on purpose: 50 USDC or 400 XLM per approval.

Report a problem privately through GitHub: Security, then "Report a vulnerability".

## What the contract can and can't do

- `pull` is the only function that moves money. It sends from the payer straight to the spender named in the grant.
- There is no admin, no upgrade function and no way to change a cap. A bug can't be patched in place either. The fix would be a new contract.
- The contract never routes money through itself. Anyone can still send tokens to its address by mistake, and those would be stuck.

## Attacks we tried

Each one is an automated test. Rust tests are in `contracts/sundial/src`, the rest in `apps/web/tests`.

| Attack | Result | Test |
| --- | --- | --- |
| Draw at or after the end date, at 8 ledger speeds and 5 lengths | Refused | `ends_on_the_date_at_any_speed` |
| Draw more than is left, including `i128` extremes | Refused | `i128_edges_are_refused` |
| Draw as a stranger, or as the payer | Refused | `only_the_right_person_can_pull_or_stop` |
| Stop someone else's grant | Refused | `only_the_right_person_can_pull_or_stop` |
| Draw after it was stopped | Refused | `draw_after_stop_is_refused` |
| Use up another grant's share of the pooled allowance | Refused | `random_sequences_1` to `_4` |
| Sweep or stop twice to release money twice | Nothing released | `stop_and_sweep_are_repeatable_and_release_nothing_twice` |
| Grant without the payer's nested approve | Refused | `grant_without_nested_approve_authorization_fails` |
| Slip an extra call into what the payer signs | The site stops before the wallet opens | `stops if anything else was slipped in` |
| Have the sponsor pay for another contract, a second operation, a payment or a huge fee | Refused | `sponsor.test.ts` |

## Things to know

- **A new grant restores cleared permission.** If a payer zeroes Sundial's token permission by hand and later makes a new grant in that token, the new approval covers their older grants too. End grants with "End now", not only in the wallet.
- **Grant numbers are shared.** Two payers who approve in the same few seconds can clash. The later one fails safely, and the site prepares it again and asks for one more signature. Someone could cause this on purpose, at their own expense. It delays approvals and can't take money.
- **Past 2.5 seconds.** If ledgers averaged faster than 2.5 seconds, an 89-day grant could end early. It could never end late.
- **Time comes from validators.** The end date is exact to one ledger's close time.

## Fee sponsor

- Accepts one signed transaction holding one call to our contract's `grant`, `pull`, `stop` or `sweep`, authorized only by its source account and expiring within ten minutes.
- Simulates it, checks its sequence number, then pays.
- Limits: 1 XLM per transaction, 20 XLM and 20 transactions per wallet each day, 20 requests per IP every ten minutes.
- Daily limits are computed from the sponsor account's own transactions on Horizon, so they survive restarts. The IP limit is per server instance and best effort.
- The worst case is losing the sponsor account's small XLM balance. It has no power over anyone's grants.

## Website

- Scripts need a per-request nonce. The page can only connect to itself, Horizon and the RPC server. Inline styles are allowed, because the wallet picker writes them.
- No analytics. The browser stores the last wallet used and whether the tour has been seen. The wallet library keeps its own copy of the wallet choice.

## Dependencies

Checked 24 December 2026.

- `npm audit`: 0 high or moderate, 14 low. All 14 trace to `elliptic`, which has no fixed release and comes in through wallet libraries. We pin patched versions of six other packages with `overrides`.
- `cargo audit`: see `TEST_REPORT.md`.
