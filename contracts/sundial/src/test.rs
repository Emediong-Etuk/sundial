extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
    Env,
};

pub const DAY: u64 = 86_400;
pub const START: u64 = 1_798_000_000;
pub const START_LEDGER: u32 = 66_168_268;

pub struct S {
    pub e: Env,
    pub c: SundialClient<'static>,
    pub t: Address,
    pub x: Address,
    pub from: Address,
    pub sp: Address,
}

pub fn setup() -> S {
    // Snapshots are off: thousands of property cases would write a file each.
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.ledger().with_mut(|l| {
        l.timestamp = START;
        l.sequence_number = START_LEDGER;
        l.max_entry_ttl = 3_110_400;
        l.min_persistent_entry_ttl = 2_073_600;
        l.min_temp_entry_ttl = 17_280;
    });
    let t = e
        .register_stellar_asset_contract_v2(Address::generate(&e))
        .address();
    let x = e
        .register_stellar_asset_contract_v2(Address::generate(&e))
        .address();
    let id = e.register(Sundial, (t.clone(), 1_000i128, x.clone(), 1_000i128));
    let from = Address::generate(&e);
    let sp = Address::generate(&e);
    StellarAssetClient::new(&e, &t).mint(&from, &10_000);
    let c = SundialClient::new(&e, &id);
    S {
        e,
        c,
        t,
        x,
        from,
        sp,
    }
}

impl S {
    pub fn live(&self) -> u32 {
        self.e.ledger().sequence() + 3_110_399
    }
    pub fn at(&self, secs: u64, close_ms: u64) {
        self.e.ledger().with_mut(|l| {
            l.timestamp = START + secs;
            l.sequence_number = START_LEDGER + (secs * 1000 / close_ms) as u32;
        });
    }
}

/// The bug: the same "30 day" approval, three network speeds.
#[test]
fn plain_approval_drifts() {
    for (ms, day, want) in [
        (5628u64, 33u64, 500i128),
        (5000, 29, 500),
        (2500, 16, 0),
        (2500, 29, 0),
    ] {
        let s = setup();
        let tk = TokenClient::new(&s.e, &s.t);
        tk.approve(
            &s.from,
            &s.sp,
            &500,
            &(s.e.ledger().sequence() + 30 * 17_280),
        );
        s.at(day * DAY, ms);
        assert_eq!(tk.allowance(&s.from, &s.sp), want, "ms {ms} day {day}");
    }
}

/// The fix: last second works, end date does not, at every speed and length.
#[test]
fn ends_on_the_date_at_any_speed() {
    for ms in [2500u64, 3000, 4000, 4500, 5000, 5628, 7000, 20000] {
        for days in [1u64, 7, 30, 60, 89] {
            let s = setup();
            let end = START + days * DAY;
            let id = s.c.grant(&s.from, &s.sp, &s.t, &500, &end, &s.live());
            s.at(days * DAY - 1, ms);
            assert_eq!(s.c.pull(&id, &200), 300);
            s.at(days * DAY, ms);
            assert_eq!(
                s.c.try_pull(&id, &1),
                Err(Ok(Error::Ended.into())),
                "ms {ms} days {days}"
            );
            assert_eq!(TokenClient::new(&s.e, &s.t).balance(&s.sp), 200);
        }
    }
}

#[test]
fn two_grants_share_one_allowance() {
    let s = setup();
    let b = Address::generate(&s.e);
    let tk = TokenClient::new(&s.e, &s.t);
    let a1 =
        s.c.grant(&s.from, &s.sp, &s.t, &500, &(START + DAY), &s.live());
    let a2 =
        s.c.grant(&s.from, &b, &s.t, &300, &(START + 9 * DAY), &s.live());
    assert_eq!(tk.allowance(&s.from, &s.c.address), 800);
    s.c.pull(&a1, &500);
    s.c.pull(&a2, &300);
    assert_eq!(
        (
            tk.balance(&s.sp),
            tk.balance(&b),
            s.c.pool(&s.from, &s.t).total
        ),
        (500, 300, 0)
    );
}

#[test]
fn stop_and_sweep() {
    let s = setup();
    let id =
        s.c.grant(&s.from, &s.sp, &s.t, &500, &(START + DAY), &s.live());
    let i2 =
        s.c.grant(&s.from, &s.sp, &s.t, &100, &(START + DAY), &s.live());
    s.c.stop(&id);
    assert_eq!(s.c.try_pull(&id, &1), Err(Ok(Error::OverRemaining.into())));
    assert_eq!(s.c.pool(&s.from, &s.t).total, 100);
    assert!(s.c.try_sweep(&i2).is_err());
    s.at(DAY, 5000);
    s.c.sweep(&i2);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 0);
}

#[test]
fn rejects_bad_input() {
    let s = setup();
    let l = s.live();
    let g = |a: i128, end: u64, lu: u32| s.c.try_grant(&s.from, &s.sp, &s.t, &a, &end, &lu);
    assert_eq!(g(0, START + DAY, l), Err(Ok(Error::BadAmount.into())));
    assert_eq!(g(1001, START + DAY, l), Err(Ok(Error::OverCap.into())));
    assert_eq!(g(5, START, l), Err(Ok(Error::BadEndDate.into())));
    assert_eq!(g(5, START + 90 * DAY, l), Err(Ok(Error::BadEndDate.into())));
    assert_eq!(
        g(5, START + 30 * DAY, s.e.ledger().sequence() + 518_400),
        Err(Ok(Error::AllowanceTooShort.into()))
    );
    let other = Address::generate(&s.e);
    assert_eq!(
        s.c.try_grant(&s.from, &s.sp, &other, &5, &(START + DAY), &l),
        Err(Ok(Error::TokenNotAllowed.into()))
    );
    assert_eq!(
        s.c.try_grant(&s.from, &s.from, &s.t, &5, &(START + DAY), &l),
        Err(Ok(Error::SelfGrant.into()))
    );
}

#[test]
#[should_panic]
fn stranger_cannot_pull() {
    let s = setup();
    let id =
        s.c.grant(&s.from, &s.sp, &s.t, &500, &(START + DAY), &s.live());
    s.e.set_auths(&[]);
    s.c.pull(&id, &1);
}

#[test]
#[should_panic]
fn stranger_cannot_stop() {
    let s = setup();
    let id =
        s.c.grant(&s.from, &s.sp, &s.t, &500, &(START + DAY), &s.live());
    s.e.set_auths(&[]);
    s.c.stop(&id);
}
