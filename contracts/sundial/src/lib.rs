#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env,
};

/// Fastest average ledger close we promise to survive for a full-length grant.
pub const MIN_CLOSE_MS: u64 = 2_500;
/// 89 days. 89 days at 2.5 s is 3,075,840 ledgers, inside the 3,110,399 TTL ceiling.
pub const MAX_SECONDS: u64 = 89 * 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    TokenNotAllowed = 1,
    BadAmount = 2,
    OverCap = 3,
    BadEndDate = 4,
    AllowanceTooShort = 5,
    NotFound = 6,
    Ended = 7,
    OverRemaining = 8,
    SelfGrant = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grant {
    pub from: Address,
    pub spender: Address,
    pub token: Address,
    pub amount: i128,
    pub remaining: i128,
    pub ends_at: u64,
    pub created_at: u64,
    pub created_ledger: u32,
}

/// Sum of what is still spendable across one payer's grants in one token.
/// SEP-41 keeps a single allowance per (from, spender) and `approve` overwrites it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub total: i128,
    pub live_until: u32,
}

#[contracttype]
pub enum Key {
    Cap(Address),
    Next,
    Grant(u64),
    Pool(Address, Address),
}

#[contractevent]
pub struct Granted {
    #[topic]
    pub id: u64,
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub token: Address,
    pub amount: i128,
    pub ends_at: u64,
    pub ledger: u32,
}

#[contractevent]
pub struct Pulled {
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub remaining: i128,
    pub at: u64,
    pub ledger: u32,
}

#[contractevent]
pub struct Stopped {
    #[topic]
    pub id: u64,
    pub released: i128,
    pub at: u64,
    pub ledger: u32,
}

#[contract]
pub struct Sundial;

#[contractimpl]
impl Sundial {
    /// Two tokens, each with a per-grant cap. No admin, no upgrade path.
    pub fn __constructor(e: Env, usdc: Address, usdc_cap: i128, xlm: Address, xlm_cap: i128) {
        e.storage().instance().set(&Key::Cap(usdc), &usdc_cap);
        e.storage().instance().set(&Key::Cap(xlm), &xlm_cap);
        e.storage().instance().set(&Key::Next, &1u64);
    }

    /// `live_until` is passed in, not derived, because it is part of what the payer signs.
    pub fn grant(
        e: Env,
        from: Address,
        spender: Address,
        token: Address,
        amount: i128,
        ends_at: u64,
        live_until: u32,
    ) -> u64 {
        from.require_auth();
        let cap: i128 = e
            .storage()
            .instance()
            .get(&Key::Cap(token.clone()))
            .unwrap_or_else(|| panic_with_error!(&e, Error::TokenNotAllowed));
        if from == spender {
            panic_with_error!(&e, Error::SelfGrant)
        }
        if amount <= 0 {
            panic_with_error!(&e, Error::BadAmount)
        }
        if amount > cap {
            panic_with_error!(&e, Error::OverCap)
        }
        let now = e.ledger().timestamp();
        let seq = e.ledger().sequence();
        if ends_at <= now || ends_at - now > MAX_SECONDS {
            panic_with_error!(&e, Error::BadEndDate)
        }

        let pk = Key::Pool(from.clone(), token.clone());
        let old: Pool = e.storage().persistent().get(&pk).unwrap_or(Pool {
            total: 0,
            live_until: 0,
        });
        let needed = ((ends_at - now) * 1_000).div_ceil(MIN_CLOSE_MS) as u32;
        if live_until < seq + needed || live_until < old.live_until {
            panic_with_error!(&e, Error::AllowanceTooShort)
        }

        let id: u64 = e.storage().instance().get(&Key::Next).unwrap();
        e.storage().instance().set(&Key::Next, &(id + 1));
        let pool = Pool {
            total: old.total + amount,
            live_until,
        };
        let gk = Key::Grant(id);
        e.storage().persistent().set(
            &gk,
            &Grant {
                from: from.clone(),
                spender: spender.clone(),
                token: token.clone(),
                amount,
                remaining: amount,
                ends_at,
                created_at: now,
                created_ledger: seq,
            },
        );
        e.storage().persistent().set(&pk, &pool);
        let max = e.storage().max_ttl();
        e.storage().persistent().extend_ttl(&gk, max, max);
        e.storage().persistent().extend_ttl(&pk, max, max);
        e.storage().instance().extend_ttl(max, max);

        token::TokenClient::new(&e, &token).approve(
            &from,
            &e.current_contract_address(),
            &pool.total,
            &live_until,
        );
        Granted {
            id,
            from,
            spender,
            token,
            amount,
            ends_at,
            ledger: seq,
        }
        .publish(&e);
        id
    }

    /// The only path that moves money. The clock is the ledger timestamp, never the ledger number.
    pub fn pull(e: Env, id: u64, amount: i128) -> i128 {
        let mut g = Self::load(&e, id);
        g.spender.require_auth();
        let now = e.ledger().timestamp();
        if now >= g.ends_at {
            panic_with_error!(&e, Error::Ended)
        }
        if amount <= 0 {
            panic_with_error!(&e, Error::BadAmount)
        }
        if amount > g.remaining {
            panic_with_error!(&e, Error::OverRemaining)
        }
        g.remaining -= amount;
        e.storage().persistent().set(&Key::Grant(id), &g);
        Self::release(&e, &g, amount);
        token::TokenClient::new(&e, &g.token).transfer_from(
            &e.current_contract_address(),
            &g.from,
            &g.spender,
            &amount,
        );
        Pulled {
            id,
            amount,
            remaining: g.remaining,
            at: now,
            ledger: e.ledger().sequence(),
        }
        .publish(&e);
        g.remaining
    }

    /// Payer ends it early. Makes no token call, so nothing outside can make it fail.
    pub fn stop(e: Env, id: u64) {
        let g = Self::load(&e, id);
        g.from.require_auth();
        Self::close(&e, id, g);
    }

    /// Anyone may tidy up a grant whose date has passed.
    pub fn sweep(e: Env, id: u64) {
        let g = Self::load(&e, id);
        if e.ledger().timestamp() < g.ends_at {
            panic_with_error!(&e, Error::BadEndDate)
        }
        Self::close(&e, id, g);
    }

    pub fn get(e: Env, id: u64) -> Grant {
        Self::load(&e, id)
    }

    pub fn pool(e: Env, from: Address, token: Address) -> Pool {
        e.storage()
            .persistent()
            .get(&Key::Pool(from, token))
            .unwrap_or(Pool {
                total: 0,
                live_until: 0,
            })
    }

    pub fn next_id(e: Env) -> u64 {
        e.storage().instance().get(&Key::Next).unwrap()
    }

    fn load(e: &Env, id: u64) -> Grant {
        e.storage()
            .persistent()
            .get(&Key::Grant(id))
            .unwrap_or_else(|| panic_with_error!(e, Error::NotFound))
    }

    fn release(e: &Env, g: &Grant, amount: i128) {
        let pk = Key::Pool(g.from.clone(), g.token.clone());
        let mut p: Pool = e.storage().persistent().get(&pk).unwrap();
        p.total -= amount;
        e.storage().persistent().set(&pk, &p);
    }

    fn close(e: &Env, id: u64, mut g: Grant) {
        let released = g.remaining;
        g.remaining = 0;
        e.storage().persistent().set(&Key::Grant(id), &g);
        Self::release(e, &g, released);
        Stopped {
            id,
            released,
            at: e.ledger().timestamp(),
            ledger: e.ledger().sequence(),
        }
        .publish(e);
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_edges;
#[cfg(test)]
mod test_invariants;
