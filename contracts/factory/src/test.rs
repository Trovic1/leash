//! Factory tests. They deploy the real vault Wasm, so build it first:
//!   cargo build -p leash-vault --target wasm32v1-none --release
//! (or `stellar contract build`). `make test` does both.

#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, BytesN, String};

mod vault {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/leash_vault.wasm");
}

fn setup() -> (Env, LeashFactoryClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let hash = env.deployer().upload_contract_wasm(vault::WASM);
    let factory = env.register(LeashFactory, (hash,));
    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer).address();
    (env.clone(), LeashFactoryClient::new(&env, &factory), token)
}

#[test]
fn creates_a_working_vault() {
    let (env, factory, token) = setup();
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let shop = Address::generate(&env);
    let salt = BytesN::from_array(&env, &[7; 32]);

    let predicted = factory.predict(&owner, &salt);
    let addr = factory.create(&owner, &agent, &token, &50, &200, &salt);
    assert_eq!(addr, predicted);
    assert_eq!(factory.leashes_of(&owner), soroban_sdk::vec![&env, addr.clone()]);

    // The new vault has the right rules and works end to end.
    StellarAssetClient::new(&env, &token).mint(&addr, &1_000);
    let v = vault::Client::new(&env, &addr);
    let st = v.status();
    assert_eq!(st.owner, owner);
    assert_eq!(st.agent, agent);
    assert_eq!(st.daily_cap, 200);
    v.allow(&shop, &String::from_str(&env, "shop"));
    assert_eq!(v.pay(&shop, &10, &String::from_str(&env, "x")), vault::PayResult::Paid);
}

#[test]
fn same_salt_different_owners_do_not_collide() {
    let (env, factory, token) = setup();
    let salt = BytesN::from_array(&env, &[1; 32]);
    let a = factory.create(&Address::generate(&env), &Address::generate(&env), &token, &5, &5, &salt);
    let b = factory.create(&Address::generate(&env), &Address::generate(&env), &token, &5, &5, &salt);
    assert_ne!(a, b);
}

#[test]
fn create_needs_owner_signature() {
    let (env, factory, token) = setup();
    let owner = Address::generate(&env);
    factory.create(&owner, &Address::generate(&env), &token, &5, &5, &BytesN::from_array(&env, &[2; 32]));
    let auths = env.auths();
    assert_eq!(auths[0].0, owner);
}

#[test]
fn caps_leashes_per_owner() {
    let (env, factory, token) = setup();
    let owner = Address::generate(&env);
    for i in 0..MAX_LEASHES_PER_OWNER {
        let salt = BytesN::from_array(&env, &[i as u8; 32]);
        factory.create(&owner, &Address::generate(&env), &token, &5, &5, &salt);
    }
    let res = factory.try_create(&owner, &Address::generate(&env), &token, &5, &5, &BytesN::from_array(&env, &[99; 32]));
    assert_eq!(res, Err(Ok(FactoryError::TooManyLeashes.into())));
}
