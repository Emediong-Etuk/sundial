# Test report

Everything here was run on 24 December 2026. A line that says "not done" has not been done.

## Results

| What | Command | Result |
| --- | --- | --- |
| Contract unit, edge and authorization tests | `cargo test` | 21 passed, 0 failed |
| Contract, 10,000 random sequences against an independent model | included in `cargo test` | 4 of 4 groups of 2,500 passed |
| Contract lint and format | `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` | clean |
| Website and fee sponsor units | `npm test -w apps/web` | 59 passed, 0 failed |
| Types | `npm run typecheck` | clean |
| Every page and flow in Chromium, desktop and 360px, on a simulated network | `npm run test:e2e -- --project chrome --project chrome-360` | 34 passed, 0 failed |
| Every contract action on Stellar testnet, using the website's own code | `npm run e2e:testnet` | passed |
| The fee sponsor paying for a real testnet approval | same, with `SPONSOR_URL` set | passed. The sponsor paid 0.2108474 XLM, the payer 0 |
| A person approving 5 XLM and ending it early in Freighter, on testnet | by hand, approval 5 | passed. We drew 2 XLM in between. After it ended, drawing 3 XLM or the smallest unit was refused |
| Contract built from a clean clone in a different folder | `stellar contract build` | identical wasm hash |
| Ten-minute speed experiment | `npm run experiment` | plain ended near 120 s, Sundial at 600 s. See [below](#speed-experiment) |
| Live site on Vercel | plain page requests | home, new, proof and approval pages return the right testnet data. Not run in our automated browser: Vercel's bot check blocks it |
| A person on the live site | by hand, approval 8 | passed. The replay read live on a phone, and the six-step tour fit its screen. On testnet, Freighter approved 5 XLM, then ended it 25 seconds later |
| Accessibility, Lighthouse, all four pages | Lighthouse mobile preset | 100 on each |
| Performance, Lighthouse, against live networks | Lighthouse mobile preset | home 97, approval 96, new 94, proof 97 |

`npm run verify` passes every check: both mainnet ledger windows, the wasm hash, all 45 testnet transactions, the deployed code, all 8 approvals on the contract, and its zero balances. It prints a note that Sundial isn't on mainnet.

## Speed experiment

Two approvals each promised 600 seconds, on a local network closing one ledger a second. We tried to draw from each about every 10 seconds, 63 times each.

| | Last draw that worked | First refusal |
| --- | --- | --- |
| Plain approval, 120 ledgers | 113 s | 122 s |
| Sundial | 593 s | 602 s |

The plain approval ended about 8 minutes early. Sundial kept its time.

This is a local network, not testnet or mainnet. Raw log: [`evidence/speed-experiment.json`](evidence/speed-experiment.json).

## Problems we found and fixed

| Found by | Problem | Fix |
| --- | --- | --- |
| Testnet run | Real servers return a bare `Error(Contract, #13)`. Our messages expected log text, so people saw "The network refused this." | Messages now go by code and function. The exact testnet texts are unit tests |
| Testnet run | An approval of exactly 89 days could be refused, because time passes while the payer signs | The test asks for five minutes less. The contract's limit is unchanged |
| Our own review | We reset the transaction log after two stopped runs and lost 25 testnet entries | Restored from Horizon. The send helper now logs every transaction it sends |
| First run on Windows | The site would not build. Our lockfile listed only the Linux builds of Next.js and other tools | Regenerated with every platform, same versions. Simulated Windows and Mac installs now fetch the right files |
| Pricing the mainnet deploy | The first approval after a deploy pays to store the contract itself for months: 16.8 XLM on testnet, about 6 XLM on mainnet. The sponsor would refuse it | The deploy script now prepays that storage |
| Lighthouse, live data | The approval page scored 64 on a throttled phone. It waited for the whole Stellar SDK | It now arrives from the server already filled in, and scores 96 |
| Live replay | A 30-day approval 4 minutes off was labelled late | Under 15 minutes now reads "On time", with the exact difference still shown |

## Not tested

- **Most real wallets.** Freighter has approved and ended approvals on testnet, both locally and on the live site. Taking money and clearing the token permission haven't been done from a real wallet. No other wallet, and no phone wallet, has been tried. Automated browser tests use a stand-in wallet.
- **Firefox and Safari.** Both are configured in `apps/web/playwright.config.ts`, but we have only run Chromium.
- **Mainnet.** Nothing has been deployed or sent there. Sundial runs on testnet.
- **Real users.** None yet.
- **A screen reader.** We ran automated accessibility checks and keyboard tests only.
- **An outside audit.** None.

## Dependency checks

`npm audit`: 0 high, 0 moderate, 14 low. All 14 trace to `elliptic`, which has no fixed release.

`cargo audit`: 2 vulnerabilities, `crypto-bigint` 0.5.5 (RUSTSEC-2026-0387) and `curve25519-dalek` 4.1.3 (RUSTSEC-2026-0620), and 2 unmaintained crates, `chrono` and `paste`. The two vulnerable crates come in through the Soroban SDK's test host. Neither is compiled into the deployed contract.
