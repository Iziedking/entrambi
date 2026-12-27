extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke,
        MuxedAddress as _,
    },
    token::StellarAssetClient,
    IntoVal, Val, Vec,
};

const NOW: u64 = 1_000_000;
const AFTER: u64 = NOW + 7 * 24 * 60 * 60;
const AMOUNT: i128 = 5_000_000_000_000;
const TAG: u64 = 7_001;

struct Setup {
    env: Env,
    client: EntrambiClient<'static>,
    token: TokenClient<'static>,
    line: Address,
    buyer: Address,
    payout: Address,
    terms: BytesN<32>,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let line = Address::generate(&env);
    let buyer = Address::generate(&env);
    let payout = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &(AMOUNT * 4));
    let contract = env.register(Entrambi, (sac.address(), line.clone()));
    Setup {
        client: EntrambiClient::new(&env, &contract),
        token: TokenClient::new(&env, &sac.address()),
        terms: BytesN::from_array(&env, &[7; 32]),
        env,
        line,
        buyer,
        payout,
    }
}

impl Setup {
    fn open_unnamed(&self) -> u64 {
        self.client
            .open(&self.payout, &TAG, &AMOUNT, &self.terms, &AFTER)
    }
    fn open(&self) -> u64 {
        let id = self.open_unnamed();
        self.client.name_buyer(&id, &self.buyer);
        id
    }
    fn lock(&self, id: u64) {
        self.client.lock(
            &id,
            &self.buyer,
            &self.payout,
            &TAG,
            &AMOUNT,
            &self.terms,
            &AFTER,
        );
    }
    fn tagged(&self) -> MuxedAddress {
        MuxedAddress::new(self.payout.clone(), TAG)
    }
    fn held(&self) -> i128 {
        self.token.balance(&self.client.address)
    }
    /// Lets `who` sign this one call and nobody sign anything else.
    fn only(&self, who: &Address, func: &'static str, args: Vec<Val>) {
        self.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &self.client.address,
                fn_name: func,
                args,
                sub_invokes: &[],
            },
        }]);
    }
}

#[test]
fn any_different_value_does_not_lock() {
    let s = setup();
    let id = s.open();
    let other = Address::generate(&s.env);
    let bad_terms = BytesN::from_array(&s.env, &[8; 32]);
    let c = &s.client;
    let (b, p, t) = (&s.buyer, &s.payout, &s.terms);
    let tries = [
        (
            c.try_lock(&id, b, &other, &TAG, &AMOUNT, t, &AFTER),
            Error::PayoutDiffers,
        ),
        (
            c.try_lock(&id, b, p, &(TAG + 1), &AMOUNT, t, &AFTER),
            Error::PayoutIdDiffers,
        ),
        (
            c.try_lock(&id, b, p, &TAG, &(AMOUNT - 1), t, &AFTER),
            Error::AmountDiffers,
        ),
        (
            c.try_lock(&id, b, p, &TAG, &(AMOUNT + 1), t, &AFTER),
            Error::AmountDiffers,
        ),
        (
            c.try_lock(&id, b, p, &TAG, &AMOUNT, &bad_terms, &AFTER),
            Error::TermsDiffer,
        ),
        (
            c.try_lock(&id, b, p, &TAG, &AMOUNT, t, &(AFTER + 1)),
            Error::DeadlineDiffers,
        ),
    ];
    for (got, want) in tries {
        assert_eq!(got, Err(Ok(want)));
    }
    assert_eq!(s.client.get(&id).state, State::Open);
    assert_eq!(s.held(), 0);
    s.lock(id);
    assert_eq!(s.client.get(&id).state, State::Locked);
    assert_eq!(s.held(), AMOUNT);
}

#[test]
fn only_the_named_buyer_can_lock() {
    let s = setup();
    let id = s.open_unnamed();
    let c = &s.client;
    let stranger = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token.address).mint(&stranger, &AMOUNT);
    // A stranger copies every public value exactly.
    let copy = |who: &Address| c.try_lock(&id, who, &s.payout, &TAG, &AMOUNT, &s.terms, &AFTER);
    assert_eq!(copy(&s.buyer), Err(Ok(Error::NotTheNamedBuyer)));
    assert_eq!(copy(&stranger), Err(Ok(Error::NotTheNamedBuyer)));
    c.name_buyer(&id, &s.buyer);
    assert_eq!(copy(&stranger), Err(Ok(Error::NotTheNamedBuyer)));
    // The name can be corrected before the lock, and only the last one counts.
    c.name_buyer(&id, &stranger);
    assert_eq!(copy(&s.buyer), Err(Ok(Error::NotTheNamedBuyer)));
    c.name_buyer(&id, &s.buyer);
    assert_eq!(s.held(), 0);
    s.lock(id);
    assert_eq!(c.get(&id).buyer, Some(s.buyer.clone()));
    // After the lock, and after the money has left, the name is fixed.
    assert_eq!(c.try_name_buyer(&id, &stranger), Err(Ok(Error::WrongState)));
    c.release(&id, s.tagged());
    assert_eq!(c.try_name_buyer(&id, &stranger), Err(Ok(Error::WrongState)));
    assert_eq!(c.try_name_buyer(&99, &stranger), Err(Ok(Error::NoSuchDeal)));
}

#[test]
fn only_the_line_can_name_the_buyer() {
    let s = setup();
    let id = s.open_unnamed();
    let stranger = Address::generate(&s.env);
    for who in [&stranger, &s.buyer, &s.payout] {
        s.only(who, "name_buyer", (id, who.clone()).into_val(&s.env));
        assert!(s.client.try_name_buyer(&id, who).is_err());
    }
    assert_eq!(s.client.get(&id).buyer, None);
    s.only(
        &s.line,
        "name_buyer",
        (id, s.buyer.clone()).into_val(&s.env),
    );
    s.client.name_buyer(&id, &s.buyer);
    assert_eq!(s.client.get(&id).buyer, Some(s.buyer.clone()));
}

#[test]
fn a_deal_stays_stored_longer_than_the_longest_wait() {
    let s = setup();
    let id = s.open();
    s.lock(id);
    let ledgers = s.env.as_contract(&s.client.address, || {
        let deal = s.env.storage().persistent().get_ttl(&Key::Deal(id));
        deal.min(s.env.storage().instance().get_ttl())
    });
    assert!(u64::from(ledgers) * 5 > 2 * MAX_WAIT, "{ledgers} ledgers");
}

#[test]
fn only_the_line_can_open_and_only_the_buyer_can_lock() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let args = (s.payout.clone(), TAG, AMOUNT, s.terms.clone(), AFTER);
    s.only(&stranger, "open", args.into_val(&s.env));
    assert!(s
        .client
        .try_open(&s.payout, &TAG, &AMOUNT, &s.terms, &AFTER)
        .is_err());
    s.env.mock_all_auths();
    let id = s.open();
    let args = (
        id,
        s.buyer.clone(),
        s.payout.clone(),
        TAG,
        AMOUNT,
        s.terms.clone(),
        AFTER,
    );
    s.only(&s.line, "lock", args.into_val(&s.env));
    assert!(s
        .client
        .try_lock(&id, &s.buyer, &s.payout, &TAG, &AMOUNT, &s.terms, &AFTER)
        .is_err());
    assert_eq!(s.held(), 0);
}

#[test]
fn after_the_lock_the_line_the_farmer_and_a_stranger_cannot_take_it() {
    let s = setup();
    let id = s.open();
    s.lock(id);
    let stranger = Address::generate(&s.env);
    for who in [&s.line, &s.payout, &stranger] {
        for to in [s.tagged(), MuxedAddress::new((*who).clone(), TAG)] {
            s.only(who, "release", (id, to.clone()).into_val(&s.env));
            assert!(s.client.try_release(&id, &to).is_err());
        }
        s.only(who, "refund", (id,).into_val(&s.env));
        assert_eq!(s.client.try_refund(&id), Err(Ok(Error::TooEarly)));
        let args = (
            id,
            who.clone(),
            who.clone(),
            TAG,
            AMOUNT,
            s.terms.clone(),
            AFTER,
        );
        s.only(who, "lock", args.into_val(&s.env));
        assert_eq!(
            s.client
                .try_lock(&id, who, who, &TAG, &AMOUNT, &s.terms, &AFTER),
            Err(Ok(Error::WrongState))
        );
        s.only(who, "name_buyer", (id, who.clone()).into_val(&s.env));
        assert!(s.client.try_name_buyer(&id, who).is_err());
        s.env.set_auths(&[]);
        assert_eq!(s.held(), AMOUNT);
        assert_eq!(s.token.balance(who), 0);
    }
    // A new record by the line gets a new number and leaves the old one alone.
    s.env.mock_all_auths();
    let before = s.client.get(&id);
    let next = s.client.open(&stranger, &TAG, &AMOUNT, &s.terms, &AFTER);
    assert_eq!(next, id + 1);
    assert_eq!(s.client.get(&id), before);
}

#[test]
fn even_the_buyer_can_release_only_to_the_locked_account_and_number() {
    let s = setup();
    let id = s.open();
    s.lock(id);
    let other = Address::generate(&s.env);
    let c = &s.client;
    assert_eq!(
        c.try_release(&id, MuxedAddress::new(other, TAG)),
        Err(Ok(Error::PayoutDiffers))
    );
    assert_eq!(
        c.try_release(&id, MuxedAddress::new(s.payout.clone(), TAG + 1)),
        Err(Ok(Error::PayoutIdDiffers))
    );
    assert_eq!(
        c.try_release(&id, MuxedAddress::from(s.payout.clone())),
        Err(Ok(Error::PayoutIdDiffers))
    );
    assert_eq!(s.held(), AMOUNT);
    c.release(&id, s.tagged());
    let events = std::format!("{:?}", s.env.events().all());
    assert!(
        events.contains("to_muxed_id") && events.contains("7001"),
        "{events}"
    );
    assert!(events.contains("released"), "{events}");
    assert_eq!(s.token.balance(&s.payout), AMOUNT);
    assert_eq!(s.held(), 0);
}

#[test]
fn money_leaves_a_deal_only_once() {
    let s = setup();
    let (a, b) = (s.open(), s.open());
    s.lock(a);
    s.lock(b);
    s.client.release(&a, s.tagged());
    s.env.ledger().set_timestamp(AFTER);
    s.client.refund(&b);
    assert_eq!(s.held(), 0);
    // A third locked deal gives the contract money that a second exit could take.
    s.env.ledger().set_timestamp(NOW);
    let c = s.open();
    s.lock(c);
    s.env.ledger().set_timestamp(AFTER);
    for id in [a, b] {
        assert_eq!(
            s.client.try_release(&id, s.tagged()),
            Err(Ok(Error::WrongState))
        );
        assert_eq!(s.client.try_refund(&id), Err(Ok(Error::WrongState)));
    }
    assert_eq!(s.held(), AMOUNT);
}

#[test]
fn refund_needs_the_deadline_and_pays_only_the_buyer() {
    let s = setup();
    let id = s.open();
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::WrongState)));
    s.lock(id);
    s.env.ledger().set_timestamp(AFTER - 1);
    assert_eq!(s.client.try_refund(&id), Err(Ok(Error::TooEarly)));
    s.env.ledger().set_timestamp(AFTER);
    s.env.set_auths(&[]);
    s.client.refund(&id);
    assert_eq!(s.token.balance(&s.buyer), AMOUNT * 4);
    assert_eq!(s.token.balance(&s.payout), 0);
    assert_eq!(s.client.get(&id).state, State::Refunded);
}

#[test]
fn the_buyer_can_still_release_after_the_deadline() {
    let s = setup();
    let id = s.open();
    s.lock(id);
    s.env.ledger().set_timestamp(AFTER + 1);
    s.client.release(&id, s.tagged());
    assert_eq!(s.token.balance(&s.payout), AMOUNT);
}

#[test]
fn bad_amounts_and_deadlines_are_refused() {
    let s = setup();
    let c = &s.client;
    for amount in [0, -1] {
        assert_eq!(
            c.try_open(&s.payout, &TAG, &amount, &s.terms, &AFTER),
            Err(Ok(Error::BadAmount))
        );
    }
    for after in [NOW - 1, NOW, NOW + MAX_WAIT + 1, u64::MAX] {
        assert_eq!(
            c.try_open(&s.payout, &TAG, &AMOUNT, &s.terms, &after),
            Err(Ok(Error::BadDeadline))
        );
    }
    let id = s.open();
    s.env.ledger().set_timestamp(AFTER);
    assert_eq!(
        c.try_lock(&id, &s.buyer, &s.payout, &TAG, &AMOUNT, &s.terms, &AFTER),
        Err(Ok(Error::DeadlinePassed))
    );
    assert_eq!(c.try_get(&99), Err(Ok(Error::NoSuchDeal)));
}

/// Shows why the issuer flags matter. This is what a badly made asset could do.
#[test]
fn a_bad_issuer_could_take_locked_money_and_ours_cannot() {
    for bad in [true, false] {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        if bad {
            sac.issuer().set_flag(IssuerFlags::RevocableFlag);
            sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
        }
        let asset = StellarAssetClient::new(&env, &sac.address());
        let (line, buyer, payout) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        asset.mint(&buyer, &AMOUNT);
        let contract = env.register(Entrambi, (sac.address(), line));
        let client = EntrambiClient::new(&env, &contract);
        let terms = BytesN::from_array(&env, &[7; 32]);
        let id = client.open(&payout, &TAG, &AMOUNT, &terms, &AFTER);
        client.name_buyer(&id, &buyer);
        client.lock(&id, &buyer, &payout, &TAG, &AMOUNT, &terms, &AFTER);
        assert_eq!(asset.try_set_authorized(&contract, &false).is_ok(), bad);
        assert_eq!(asset.try_clawback(&contract, &AMOUNT).is_ok(), bad);
        let left = if bad { 0 } else { AMOUNT };
        assert_eq!(asset.balance(&contract), left);
    }
}
