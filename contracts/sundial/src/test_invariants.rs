//! Model-based property tests. A plain-Rust model predicts whether every call should
//! succeed; the contract must agree on each step, and all eight invariants must hold after it.
//! 10,000 random sequences, split into four shards so they run in parallel.
extern crate std;
use super::test::{setup, DAY, START, START_LEDGER};
use super::*;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
};
use std::vec::Vec as StdVec;

const CAP: i128 = 1_000;
const FUNDS: i128 = 2_500;

#[derive(Clone, Debug)]
enum Op {
    Grant {
        payer: usize,
        spender: usize,
        token: usize,
        amount: i128,
        secs: u64,
    },
    Pull {
        pick: usize,
        amount: i128,
    },
    Stop {
        pick: usize,
    },
    Sweep {
        pick: usize,
    },
    /// Move time on by `secs` while ledgers close every `ms`.
    Advance {
        secs: u64,
        ms: u64,
    },
    /// Jump to one second before, or exactly to, the end of a grant.
    ToEnd {
        pick: usize,
        before: bool,
        ms: u64,
    },
    /// The payer zeroes the token permission outside Sundial.
    Clear {
        payer: usize,
        token: usize,
    },
}

fn op() -> impl Strategy<Value = Op> {
    let speed = 2_500u64..=20_000;
    prop_oneof![
        4 => (0..2usize, 0..3usize, 0..2usize, -2i128..=CAP + 5, 0u64..=90 * DAY).prop_map(
            |(payer, spender, token, amount, secs)| Op::Grant { payer, spender, token, amount, secs }),
        6 => (any::<usize>(), -2i128..=CAP + 5).prop_map(|(pick, amount)| Op::Pull { pick, amount }),
        1 => any::<usize>().prop_map(|pick| Op::Stop { pick }),
        1 => any::<usize>().prop_map(|pick| Op::Sweep { pick }),
        2 => (0u64..=20 * DAY, speed.clone()).prop_map(|(secs, ms)| Op::Advance { secs, ms }),
        2 => (any::<usize>(), any::<bool>(), speed).prop_map(|(pick, before, ms)| Op::ToEnd { pick, before, ms }),
        1 => (0..2usize, 0..2usize).prop_map(|(payer, token)| Op::Clear { payer, token }),
    ]
}

struct M {
    payer: usize,
    spender: usize,
    token: usize,
    amount: i128,
    remaining: i128,
    drawn: i128,
    ends_at: u64,
}

fn run(ops: StdVec<Op>) -> Result<(), TestCaseError> {
    let s = setup();
    let payers = [s.from.clone(), Address::generate(&s.e)];
    let spenders = [
        s.sp.clone(),
        Address::generate(&s.e),
        Address::generate(&s.e),
    ];
    let tokens = [s.t.clone(), s.x.clone()];
    let clients = tokens.clone().map(|t| TokenClient::new(&s.e, &t));
    clients[0].burn(&s.from, &10_000);
    for p in &payers {
        for t in &tokens {
            StellarAssetClient::new(&s.e, t).mint(p, &FUNDS);
        }
    }
    let mut grants: StdVec<M> = StdVec::new();
    let mut funds = [[FUNDS; 2]; 2];
    let mut allowed = [[0i128; 2]; 2];
    let mut got = [[0i128; 2]; 3];
    let (mut now, mut seq) = (START, START_LEDGER);

    for o in ops {
        match o {
            Op::Grant {
                payer,
                spender,
                token,
                amount,
                secs,
            } => {
                let r = s.c.try_grant(
                    &payers[payer],
                    &spenders[spender],
                    &tokens[token],
                    &amount,
                    &(now + secs),
                    &s.live(),
                );
                let want = amount > 0 && amount <= CAP && secs > 0 && secs <= MAX_SECONDS;
                prop_assert_eq!(r.is_ok(), want);
                if want {
                    prop_assert_eq!(r.unwrap().unwrap(), grants.len() as u64 + 1);
                    grants.push(M {
                        payer,
                        spender,
                        token,
                        amount,
                        remaining: amount,
                        drawn: 0,
                        ends_at: now + secs,
                    });
                    allowed[payer][token] = pool(&grants, payer, token);
                }
            }
            Op::Pull { pick, amount } if !grants.is_empty() => {
                let i = pick % grants.len();
                let g = &mut grants[i];
                let (p, t) = (g.payer, g.token);
                // Ledger speed is deliberately absent here: invariants 1 and 2 together.
                let want = now < g.ends_at
                    && amount > 0
                    && amount <= g.remaining
                    && amount <= allowed[p][t]
                    && amount <= funds[p][t];
                let r = s.c.try_pull(&(i as u64 + 1), &amount);
                prop_assert_eq!(r.is_ok(), want, "grant {} amount {} now {}", i, amount, now);
                if want {
                    g.remaining -= amount;
                    g.drawn += amount;
                    allowed[p][t] -= amount;
                    funds[p][t] -= amount;
                    got[g.spender][t] += amount;
                }
            }
            Op::Stop { pick } if !grants.is_empty() => {
                let i = pick % grants.len();
                prop_assert!(s.c.try_stop(&(i as u64 + 1)).is_ok());
                grants[i].remaining = 0;
            }
            Op::Sweep { pick } if !grants.is_empty() => {
                let i = pick % grants.len();
                let want = now >= grants[i].ends_at;
                prop_assert_eq!(s.c.try_sweep(&(i as u64 + 1)).is_ok(), want);
                if want {
                    grants[i].remaining = 0;
                }
            }
            Op::Advance { secs, ms } => step(&s.e, &mut now, &mut seq, secs, ms),
            Op::ToEnd { pick, before, ms } if !grants.is_empty() => {
                let end = grants[pick % grants.len()].ends_at - before as u64;
                let secs = end.saturating_sub(now);
                step(&s.e, &mut now, &mut seq, secs, ms);
            }
            Op::Clear { payer, token } => {
                clients[token].approve(&payers[payer], &s.c.address, &0, &0);
                allowed[payer][token] = 0;
            }
            _ => {}
        }

        for (i, g) in grants.iter().enumerate() {
            let on = s.c.get(&(i as u64 + 1));
            prop_assert_eq!(on.remaining, g.remaining);
            prop_assert!(g.drawn <= g.amount);
        }
        for t in 0..2 {
            prop_assert_eq!(clients[t].balance(&s.c.address), 0);
            for p in 0..2 {
                prop_assert_eq!(s.c.pool(&payers[p], &tokens[t]).total, pool(&grants, p, t));
                prop_assert_eq!(clients[t].balance(&payers[p]), funds[p][t]);
            }
            for (k, sp) in spenders.iter().enumerate() {
                prop_assert_eq!(clients[t].balance(sp), got[k][t]);
            }
        }
    }
    Ok(())
}

fn pool(grants: &[M], payer: usize, token: usize) -> i128 {
    grants
        .iter()
        .filter(|g| g.payer == payer && g.token == token)
        .map(|g| g.remaining)
        .sum()
}

fn step(e: &Env, now: &mut u64, seq: &mut u32, secs: u64, ms: u64) {
    *now += secs;
    *seq += (secs * 1_000 / ms) as u32;
    e.ledger().with_mut(|l| {
        l.timestamp = *now;
        l.sequence_number = *seq;
    });
}

macro_rules! shard {
    ($($name:ident),*) => {$(
        #[test]
        fn $name() {
            let cfg = ProptestConfig { cases: 2_500, failure_persistence: None, ..Default::default() };
            proptest!(cfg, |(ops in prop::collection::vec(op(), 1..24))| { run(ops)?; });
        }
    )*};
}
shard!(
    random_sequences_1,
    random_sequences_2,
    random_sequences_3,
    random_sequences_4
);
