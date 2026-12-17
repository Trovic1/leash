//! # Leash factory
//!
//! Deploys one Leash vault per agent so the dashboard can create a leash in a
//! single click. It keeps the vault Wasm hash and a list of the vaults each
//! owner created.
//!
//! The vault address is derived from `sha256(owner || salt)`, so nobody else
//! can grab the address an owner is about to use.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    xdr::ToXdr, Address, Bytes, BytesN, ContractExecutable, Env, Vec,
};

/// Most vaults one owner can create through this factory.
pub const MAX_LEASHES_PER_OWNER: u32 = 20;

const TTL_THRESHOLD: u32 = 120_960; // ~7 days
const TTL_EXTEND_TO: u32 = 518_400; // ~30 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FactoryError {
    /// This owner already has `MAX_LEASHES_PER_OWNER` vaults.
    TooManyLeashes = 1,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// Wasm hash of the uploaded vault contract (instance storage).
    WasmHash,
    /// Vaults created by an owner, `Vec<Address>` (persistent storage).
    Leashes(Address),
}

/// A new leash was created.
#[contractevent(topics = ["leash", "created"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Created {
    #[topic]
    pub owner: Address,
    pub vault: Address,
    pub agent: Address,
}

#[contract]
pub struct LeashFactory;

#[contractimpl]
impl LeashFactory {
    /// `vault_wasm_hash` comes from `stellar contract upload` of the vault Wasm.
    pub fn __constructor(env: Env, vault_wasm_hash: BytesN<32>) {
        env.storage()
            .instance()
            .set(&DataKey::WasmHash, &vault_wasm_hash);
        bump_instance(&env);
    }

    /// Deploy a new vault for `owner`. The owner signs; the agent does not
    /// need to. Returns the vault's address. Fund it afterwards with a normal
    /// token transfer.
    pub fn create(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        per_tx_cap: i128,
        daily_cap: i128,
        salt: BytesN<32>,
    ) -> Address {
        owner.require_auth();

        let key = DataKey::Leashes(owner.clone());
        let mut list: Vec<Address> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Vec::new(&env));
        if list.len() >= MAX_LEASHES_PER_OWNER {
            panic_with_error!(&env, FactoryError::TooManyLeashes);
        }

        let wasm_hash: BytesN<32> = env.storage().instance().get(&DataKey::WasmHash).unwrap();
        let vault = env
            .deployer()
            .with_current_contract(owner_salt(&env, &owner, &salt))
            .deploy_contract(
                ContractExecutable::Wasm(wasm_hash),
                (owner.clone(), agent.clone(), token, per_tx_cap, daily_cap),
            );

        list.push_back(vault.clone());
        env.storage().persistent().set(&key, &list);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        bump_instance(&env);

        Created {
            owner,
            vault: vault.clone(),
            agent,
        }
        .publish(&env);
        vault
    }

    /// The address `create` would give for this owner and salt.
    pub fn predict(env: Env, owner: Address, salt: BytesN<32>) -> Address {
        env.deployer()
            .with_current_contract(owner_salt(&env, &owner, &salt))
            .deployed_address()
    }

    /// Vaults this owner created, oldest first.
    pub fn leashes_of(env: Env, owner: Address) -> Vec<Address> {
        env.storage()
            .persistent()
            .get(&DataKey::Leashes(owner))
            .unwrap_or(Vec::new(&env))
    }

    /// The vault Wasm hash this factory deploys.
    pub fn vault_wasm_hash(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::WasmHash).unwrap()
    }
}

fn owner_salt(env: &Env, owner: &Address, salt: &BytesN<32>) -> BytesN<32> {
    let mut data: Bytes = owner.clone().to_xdr(env);
    data.append(&Bytes::from(salt.clone()));
    env.crypto().sha256(&data).into()
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
