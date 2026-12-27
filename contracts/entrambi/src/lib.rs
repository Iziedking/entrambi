#![no_std]
//! Entrambi holds a buyer's money until the goods arrive.
//!
//! The phone line records the farmer's version of a deal and names the one
//! wallet that may pay. That buyer locks the money only if every value is the
//! same. From then on the phone line has no power: only the buyer can release,
//! only to the recorded account and number, and a refund goes only to the
//! buyer, after the deadline. There is no admin, no upgrade and no fee.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    Address, BytesN, Env, MuxedAddress,
};

pub const MAX_WAIT: u64 = 30 * 24 * 60 * 60;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NoSuchDeal = 1,
    BadAmount = 2,
    BadDeadline = 3,
    WrongState = 4,
    PayoutDiffers = 5,
    PayoutIdDiffers = 6,
    AmountDiffers = 7,
    TermsDiffer = 8,
    DeadlineDiffers = 9,
    DeadlinePassed = 10,
    TooEarly = 11,
    NotTheNamedBuyer = 12,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum State {
    Open = 0,
    Locked = 1,
    Released = 2,
    Refunded = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    pub amount: i128,
    /// The only wallet that may lock. After the lock, the wallet that paid.
    pub buyer: Option<Address>,
    pub payout: Address,
    pub payout_id: u64,
    pub refund_after: u64,
    pub state: State,
    pub terms_hash: BytesN<32>,
}

#[contracttype]
pub enum Key {
    Token,
    Line,
    NextId,
    Deal(u64),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct Locked {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct Released {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: u64,
}

#[contract]
pub struct Entrambi;

#[contractimpl]
impl Entrambi {
    pub fn __constructor(env: Env, token: Address, line: Address) {
        let store = env.storage().instance();
        store.set(&Key::Token, &token);
        store.set(&Key::Line, &line);
        store.set(&Key::NextId, &1u64);
    }

    /// Records the farmer's version. Moves no money.
    pub fn open(
        env: Env,
        payout: Address,
        payout_id: u64,
        amount: i128,
        terms_hash: BytesN<32>,
        refund_after: u64,
    ) -> Result<u64, Error> {
        line(&env).require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let now = env.ledger().timestamp();
        if refund_after <= now || refund_after > now + MAX_WAIT {
            return Err(Error::BadDeadline);
        }
        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap();
        env.storage().instance().set(&Key::NextId, &(id + 1));
        let deal = Deal {
            amount,
            buyer: None,
            payout,
            payout_id,
            refund_after,
            state: State::Open,
            terms_hash,
        };
        save(&env, id, &deal);
        Opened { id }.publish(&env);
        Ok(id)
    }

    /// Names the one wallet that may lock this deal. Deal values are public, so
    /// without this a stranger could copy them and lock first. The name can be
    /// corrected until the lock, and never after it.
    pub fn name_buyer(env: Env, id: u64, buyer: Address) -> Result<(), Error> {
        line(&env).require_auth();
        let mut deal = load(&env, id)?;
        if deal.state != State::Open {
            return Err(Error::WrongState);
        }
        deal.buyer = Some(buyer);
        save(&env, id, &deal);
        Ok(())
    }

    /// The buyer's version. Any difference fails and changes nothing.
    #[allow(clippy::too_many_arguments)]
    pub fn lock(
        env: Env,
        id: u64,
        buyer: Address,
        payout: Address,
        payout_id: u64,
        amount: i128,
        terms_hash: BytesN<32>,
        refund_after: u64,
    ) -> Result<(), Error> {
        buyer.require_auth();
        let mut deal = load(&env, id)?;
        if deal.state != State::Open {
            return Err(Error::WrongState);
        }
        if deal.buyer.as_ref() != Some(&buyer) {
            return Err(Error::NotTheNamedBuyer);
        }
        if payout != deal.payout {
            return Err(Error::PayoutDiffers);
        }
        if payout_id != deal.payout_id {
            return Err(Error::PayoutIdDiffers);
        }
        if amount != deal.amount {
            return Err(Error::AmountDiffers);
        }
        if terms_hash != deal.terms_hash {
            return Err(Error::TermsDiffer);
        }
        if refund_after != deal.refund_after {
            return Err(Error::DeadlineDiffers);
        }
        if env.ledger().timestamp() >= deal.refund_after {
            return Err(Error::DeadlinePassed);
        }
        deal.state = State::Locked;
        save(&env, id, &deal);
        token(&env).transfer(&buyer, env.current_contract_address(), &amount);
        Locked { id }.publish(&env);
        Ok(())
    }

    /// Pays the full amount, once, to the exact account and number that were
    /// locked. Still works after the deadline, until someone refunds.
    pub fn release(env: Env, id: u64, payout: MuxedAddress) -> Result<(), Error> {
        let mut deal = load(&env, id)?;
        let buyer = locked_buyer(&deal)?;
        buyer.require_auth();
        if payout.address() != deal.payout {
            return Err(Error::PayoutDiffers);
        }
        if payout.id() != Some(deal.payout_id) {
            return Err(Error::PayoutIdDiffers);
        }
        deal.state = State::Released;
        save(&env, id, &deal);
        token(&env).transfer(&env.current_contract_address(), &payout, &deal.amount);
        Released { id }.publish(&env);
        Ok(())
    }

    /// Anyone may ask, once the deadline is reached. Pays only the buyer.
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let mut deal = load(&env, id)?;
        let buyer = locked_buyer(&deal)?;
        if env.ledger().timestamp() < deal.refund_after {
            return Err(Error::TooEarly);
        }
        deal.state = State::Refunded;
        save(&env, id, &deal);
        token(&env).transfer(&env.current_contract_address(), &buyer, &deal.amount);
        Refunded { id }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Result<Deal, Error> {
        load(&env, id)
    }
}

fn line(env: &Env) -> Address {
    env.storage().instance().get(&Key::Line).unwrap()
}

fn token(env: &Env) -> TokenClient<'_> {
    let address: Address = env.storage().instance().get(&Key::Token).unwrap();
    TokenClient::new(env, &address)
}

fn locked_buyer(deal: &Deal) -> Result<Address, Error> {
    match (deal.state, &deal.buyer) {
        (State::Locked, Some(buyer)) => Ok(buyer.clone()),
        _ => Err(Error::WrongState),
    }
}

fn load(env: &Env, id: u64) -> Result<Deal, Error> {
    env.storage()
        .persistent()
        .get(&Key::Deal(id))
        .ok_or(Error::NoSuchDeal)
}

/// Saves a deal and keeps it, and this contract, stored for as long as allowed.
fn save(env: &Env, id: u64, deal: &Deal) {
    let key = Key::Deal(id);
    let max = env.storage().max_ttl();
    env.storage().persistent().set(&key, deal);
    env.storage().persistent().extend_ttl(&key, max / 2, max);
    env.storage().instance().extend_ttl(max / 2, max);
}

#[cfg(test)]
mod test;
