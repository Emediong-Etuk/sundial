//! One named test per edge the build brief calls out, plus exact authorization trees.
extern crate std;
use super::test::{setup, DAY, S, START};
use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    IntoVal, String,
};

fn grant(s: &S, amount: i128, days: u64) -> u64 {
    let end = s.e.ledger().timestamp() + days * DAY;
    s.c.grant(&s.from, &s.sp, &s.t, &amount, &end, &s.live())
}

#[test]
fn empty_wallet_cannot_be_drawn_and_state_is_kept() {
    let s = setup();
    let id = grant(&s, 500, 7);
    let tk = TokenClient::new(&s.e, &s.t);
    tk.transfer(&s.from, &Address::generate(&s.e), &9_900);
    assert!(s.c.try_pull(&id, &500).is_err());
    assert_eq!(s.c.get(&id).remaining, 500);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 500);
    assert_eq!(s.c.pull(&id, &100), 400);
}

#[test]
fn spender_without_trustline_cannot_draw_and_state_is_kept() {
    let s = setup();
    // A classic account address with no trustline to the test asset.
    let g = Address::from_string(&String::from_str(
        &s.e,
        "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    ));
    let id =
        s.c.grant(&s.from, &g, &s.t, &500, &(START + DAY), &s.live());
    assert!(s.c.try_pull(&id, &1).is_err());
    assert_eq!(s.c.get(&id).remaining, 500);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 500);
}

#[test]
fn permission_cleared_by_hand_blocks_draws_until_next_grant() {
    let s = setup();
    let id = grant(&s, 500, 7);
    TokenClient::new(&s.e, &s.t).approve(&s.from, &s.c.address, &0, &0);
    assert!(s.c.try_pull(&id, &1).is_err());
    assert_eq!(s.c.get(&id).remaining, 500);
    s.c.stop(&id); // Ending never depends on the token permission.
    let next = grant(&s, 50, 7);
    assert_eq!(s.c.pull(&next, &50), 0);
}

/// Worth knowing, and documented in SECURITY.md: a new grant re-approves the whole pool,
/// so it also restores older grants that were never ended through Sundial.
#[test]
fn new_grant_restores_older_unended_grants() {
    let s = setup();
    let old = grant(&s, 500, 7);
    TokenClient::new(&s.e, &s.t).approve(&s.from, &s.c.address, &0, &0);
    grant(&s, 50, 7);
    assert_eq!(s.c.pull(&old, &500), 0);
}

#[test]
fn stop_and_sweep_are_repeatable_and_release_nothing_twice() {
    let s = setup();
    let a = grant(&s, 500, 1);
    let b = grant(&s, 300, 9);
    s.at(DAY, 5_000);
    s.c.sweep(&a);
    s.c.sweep(&a);
    s.c.stop(&a);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 300);
    s.c.stop(&b);
    s.c.stop(&b);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 0);
}

#[test]
fn draw_after_stop_is_refused() {
    let s = setup();
    let id = grant(&s, 500, 7);
    s.c.pull(&id, &100);
    s.c.stop(&id);
    assert_eq!(s.c.try_pull(&id, &1), Err(Ok(Error::OverRemaining.into())));
    assert_eq!(TokenClient::new(&s.e, &s.t).balance(&s.sp), 100);
}

#[test]
fn i128_edges_are_refused() {
    let s = setup();
    let end = START + DAY;
    for (a, err) in [
        (i128::MAX, Error::OverCap),
        (i128::MIN, Error::BadAmount),
        (-1, Error::BadAmount),
    ] {
        assert_eq!(
            s.c.try_grant(&s.from, &s.sp, &s.t, &a, &end, &s.live()),
            Err(Ok(err.into()))
        );
    }
    let id = grant(&s, 1_000, 1);
    for (a, err) in [
        (i128::MAX, Error::OverRemaining),
        (i128::MIN, Error::BadAmount),
        (-1, Error::BadAmount),
        (0, Error::BadAmount),
        (1_001, Error::OverRemaining),
    ] {
        assert_eq!(s.c.try_pull(&id, &a), Err(Ok(err.into())));
    }
}

#[test]
fn time_and_ledger_argument_edges_are_refused() {
    let s = setup();
    let g = |end: u64, lu: u32| s.c.try_grant(&s.from, &s.sp, &s.t, &5, &end, &lu);
    assert_eq!(g(u64::MAX, s.live()), Err(Ok(Error::BadEndDate.into())));
    assert_eq!(g(0, s.live()), Err(Ok(Error::BadEndDate.into())));
    assert_eq!(g(START + DAY, 0), Err(Ok(Error::AllowanceTooShort.into())));
    // Past the network's longest approval: the token itself refuses.
    assert!(g(START + DAY, s.live() + 1).is_err());
    assert!(g(START + 89 * DAY, s.live()).is_ok());
}

#[test]
fn unknown_grant_is_not_found() {
    let s = setup();
    let want = Error::NotFound;
    assert_eq!(s.c.try_pull(&99, &1), Err(Ok(want.into())));
    assert_eq!(s.c.try_stop(&99), Err(Ok(want.into())));
    assert_eq!(s.c.try_sweep(&99), Err(Ok(want.into())));
}

#[test]
fn new_grant_after_old_one_expired() {
    let s = setup();
    let old = grant(&s, 500, 30);
    s.at(200 * DAY, 5_000);
    let new = grant(&s, 200, 30);
    assert_eq!(s.c.try_pull(&old, &1), Err(Ok(Error::Ended.into())));
    assert_eq!(s.c.pull(&new, &200), 0);
    s.c.sweep(&old);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 0);
}

#[test]
fn tokens_have_separate_pools() {
    let s = setup();
    StellarAssetClient::new(&s.e, &s.x).mint(&s.from, &1_000);
    grant(&s, 500, 7);
    let end = START + 7 * DAY;
    let b = s.c.grant(&s.from, &s.sp, &s.x, &70, &end, &s.live());
    s.c.pull(&b, &70);
    assert_eq!(s.c.pool(&s.from, &s.t).total, 500);
    assert_eq!(s.c.pool(&s.from, &s.x).total, 0);
}

/// Real authorization, no blanket mocking: one payer signature covers the grant and
/// exactly one nested approve, to this contract, for this amount.
#[test]
fn grant_needs_exactly_grant_plus_nested_approve() {
    let s = setup();
    let end = START + 7 * DAY;
    let live = s.live();
    let approve = MockAuthInvoke {
        contract: &s.t,
        fn_name: "approve",
        args: (&s.from, &s.c.address, 500i128, live).into_val(&s.e),
        sub_invokes: &[],
    };
    let args = (&s.from, &s.sp, &s.t, 500i128, end, live).into_val(&s.e);
    let with = |subs| MockAuthInvoke {
        contract: &s.c.address,
        fn_name: "grant",
        args,
        sub_invokes: subs,
    };
    let nested = [approve];
    let full = with(&nested);
    let auths = [MockAuth {
        address: &s.from,
        invoke: &full,
    }];
    let ok = s.c.mock_auths(&auths);
    assert!(ok
        .try_grant(&s.from, &s.sp, &s.t, &500, &end, &live)
        .is_ok());
}

#[test]
fn grant_without_nested_approve_authorization_fails() {
    let s = setup();
    let end = START + 7 * DAY;
    let live = s.live();
    let bare = MockAuthInvoke {
        contract: &s.c.address,
        fn_name: "grant",
        args: (&s.from, &s.sp, &s.t, 500i128, end, live).into_val(&s.e),
        sub_invokes: &[],
    };
    let auths = [MockAuth {
        address: &s.from,
        invoke: &bare,
    }];
    let c = s.c.mock_auths(&auths);
    assert!(c
        .try_grant(&s.from, &s.sp, &s.t, &500, &end, &live)
        .is_err());
}

#[test]
fn only_the_right_person_can_pull_or_stop() {
    let s = setup();
    let id = grant(&s, 500, 7);
    let stranger = Address::generate(&s.e);
    let call = |who: &Address, name: &'static str| {
        let args = if name == "pull" {
            (id, 10i128).into_val(&s.e)
        } else {
            (id,).into_val(&s.e)
        };
        let invoke = MockAuthInvoke {
            contract: &s.c.address,
            fn_name: name,
            args,
            sub_invokes: &[],
        };
        let auths = [MockAuth {
            address: who,
            invoke: &invoke,
        }];
        let c = s.c.mock_auths(&auths);
        if name == "pull" {
            c.try_pull(&id, &10).is_ok()
        } else {
            c.try_stop(&id).is_ok()
        }
    };
    assert!(!call(&stranger, "pull"));
    assert!(!call(&s.from, "pull"));
    assert!(!call(&stranger, "stop"));
    assert!(!call(&s.sp, "stop"));
    assert!(call(&s.sp, "pull"));
    assert!(call(&s.from, "stop"));
    assert_eq!(TokenClient::new(&s.e, &s.t).balance(&s.sp), 10);
}
