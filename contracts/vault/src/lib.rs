//! # Leash vault
//!
//! A Soroban smart wallet for an AI agent. The vault holds the money; the
//! agent can only ask it to pay. The vault decides:
//!
//! * **Caps** - a limit per payment (`per_tx_cap`) and a limit per UTC day
//!   (`daily_cap`).
//! * **Approved payees only** - the agent can pay only addresses the owner
//!   added with `allow`.
//! * **Ask, don't fail** - a payment that breaks a rule is *not* rejected.
//!   It is saved as a held request (`PayResult::Held(id)`) that the owner can
//!   `approve` or `deny`. (A failed Soroban transaction saves nothing, so the
//!   contract returns a value instead of panicking.)
//! * **Tripwire** - every held request to an *unknown* payee is a strike.
//!   The 3rd strike in one day freezes the vault by itself.
//! * **Kill switch** - the owner can `freeze` / `unfreeze` at any time. While
//!   frozen, `pay` refuses everything.
//! * **Diary** - every payment carries the agent's one-line reason, and every
//!   state change emits an event, so the dashboard can show a live log.
//!
//! Roles:
//! * `owner` - the human. Signs every rule change, approvals and withdrawals.
//! * `agent` - the AI's key. Can only call `pay`.
//!
//! Money: the vault works with one Stellar Asset Contract token (testnet XLM
//! by default). Fund it with a plain token transfer to the vault's address.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, String, Vec,
};

// ---------------------------------------------------------------------------
// Limits that keep storage and fees bounded
// ---------------------------------------------------------------------------

/// How many blocked tries to unknown payees in one day freeze the vault.
pub const TRIPWIRE_STRIKES: u32 = 3;
/// Most payees the owner can approve.
pub const MAX_PAYEES: u32 = 50;
/// Most held requests that can wait for the owner at once.
pub const MAX_PENDING: u32 = 25;
/// Longest reason (in bytes) the agent may attach to a payment.
pub const MAX_REASON_LEN: u32 = 200;
/// Longest label (in bytes) the owner may give a payee.
pub const MAX_LABEL_LEN: u32 = 64;
/// Seconds in a day; spending and strikes reset at midnight UTC.
pub const DAY_SECONDS: u64 = 86_400;

// TTL housekeeping (in ledgers, ~5s each). Keep data alive ~30 days,
// topping it up when it drops under ~7 days.
const TTL_THRESHOLD: u32 = 120_960; // ~7 days
const TTL_EXTEND_TO: u32 = 518_400; // ~30 days

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum LeashError {
    /// The vault is frozen; `pay` refuses everything until the owner unfreezes.
    Frozen = 1,
    /// Amount must be greater than zero.
    InvalidAmount = 2,
    /// Caps must be greater than zero.
    InvalidLimits = 3,
    /// The reason text is longer than `MAX_REASON_LEN` bytes.
    ReasonTooLong = 4,
    /// The payee label is longer than `MAX_LABEL_LEN` bytes.
    LabelTooLong = 5,
    /// Already `MAX_PAYEES` payees on the list.
    TooManyPayees = 6,
    /// Already `MAX_PENDING` requests waiting for the owner.
    TooManyPending = 7,
    /// No request with that id.
    RequestNotFound = 8,
    /// The request was already approved or denied.
    RequestNotPending = 9,
    /// The vault does not hold enough of the token.
    InsufficientBalance = 10,
    /// Owner and agent must be different keys.
    OwnerIsAgent = 11,
    /// The vault cannot pay itself.
    SelfPayment = 12,
    /// That address is not on the payee list.
    PayeeNotFound = 13,
}

// ---------------------------------------------------------------------------
// Stored types (also returned to the SDK / dashboard)
// ---------------------------------------------------------------------------

/// The rules the owner set.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub frozen: bool,
}

/// Spending and strikes for the current UTC day. Reset when the day changes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DayState {
    /// Day number = ledger timestamp / 86,400.
    pub day: u64,
    pub spent: i128,
    pub strikes: u32,
}

/// Why a payment was held for the owner.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HoldReason {
    /// The payee is not on the approved list (counts as a tripwire strike).
    UnknownPayee = 0,
    /// The amount is over the per-payment cap.
    OverPerTxCap = 1,
    /// The amount would take today's spending over the daily cap.
    OverDailyCap = 2,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestStatus {
    Pending = 0,
    Approved = 1,
    Denied = 2,
}

/// A payment the agent asked for that broke a rule, waiting for the owner.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub id: u64,
    pub to: Address,
    pub amount: i128,
    pub reason: String,
    pub hold_reason: HoldReason,
    pub status: RequestStatus,
    /// Ledger timestamp when the agent asked.
    pub created_at: u64,
}

/// What `pay` did.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PayResult {
    /// The money moved.
    Paid,
    /// The payment was saved as held request `id` for the owner to decide.
    Held(u64),
}

/// Everything the dashboard needs in one call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Status {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub frozen: bool,
    pub balance: i128,
    pub spent_today: i128,
    pub strikes_today: u32,
    pub pending: Vec<u64>,
}

/// One entry on the payee list.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payee {
    pub address: Address,
    pub label: String,
}

/// Storage keys.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// `Config` (instance storage).
    Config,
    /// `DayState` (instance storage).
    Day,
    /// Next request id, `u64` (instance storage).
    NextId,
    /// Ids of requests still pending, `Vec<u64>` (instance storage).
    Pending,
    /// Payee addresses in the order they were added, `Vec<Address>` (instance).
    PayeeList,
    /// Label of an approved payee, `String` (persistent storage).
    Payee(Address),
    /// A held request, `Request` (persistent storage).
    Request(u64),
}

// ---------------------------------------------------------------------------
// Events (the dashboard's live diary)
// ---------------------------------------------------------------------------

/// The agent paid an approved payee inside the caps.
#[contractevent(topics = ["leash", "paid"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paid {
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub reason: String,
}

/// A payment broke a rule and was saved for the owner.
#[contractevent(topics = ["leash", "held"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Held {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
    pub reason: String,
    pub hold_reason: HoldReason,
}

/// The owner approved a held request and the money moved.
#[contractevent(topics = ["leash", "approved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approved {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
    pub reason: String,
}

/// The owner denied a held request.
#[contractevent(topics = ["leash", "denied"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Denied {
    #[topic]
    pub id: u64,
    pub reason: String,
}

/// The vault was frozen, by the owner's kill switch or by the tripwire.
#[contractevent(topics = ["leash", "frozen"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Frozen {
    pub by_owner: bool,
}

/// The owner unfroze the vault.
#[contractevent(topics = ["leash", "unfrozen"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Unfrozen {
    pub strikes_cleared: u32,
}

/// The tripwire fired: too many blocked tries to unknown payees today.
#[contractevent(topics = ["leash", "tripped"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tripped {
    pub strikes: u32,
    pub last_to: Address,
    pub last_reason: String,
}

/// The owner added or relabelled a payee.
#[contractevent(topics = ["leash", "allowed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayeeAllowed {
    #[topic]
    pub payee: Address,
    pub label: String,
}

/// The owner removed a payee.
#[contractevent(topics = ["leash", "removed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayeeRemoved {
    #[topic]
    pub payee: Address,
}

/// The owner changed the caps.
#[contractevent(topics = ["leash", "limits"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LimitsChanged {
    pub per_tx_cap: i128,
    pub daily_cap: i128,
}

/// The owner rotated the agent key.
#[contractevent(topics = ["leash", "agent"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentChanged {
    pub agent: Address,
}

/// The owner took money out.
#[contractevent(topics = ["leash", "withdrawn"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct LeashVault;

#[contractimpl]
impl LeashVault {
    /// Runs once when the vault is deployed (by the factory or the CLI).
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        per_tx_cap: i128,
        daily_cap: i128,
    ) {
        if owner == agent {
            panic_with_error!(&env, LeashError::OwnerIsAgent);
        }
        check_limits(&env, per_tx_cap, daily_cap);
        let config = Config {
            owner,
            agent,
            token,
            per_tx_cap,
            daily_cap,
            frozen: false,
        };
        let s = env.storage().instance();
        s.set(&DataKey::Config, &config);
        s.set(&DataKey::NextId, &1u64);
        s.set(&DataKey::Pending, &Vec::<u64>::new(&env));
        s.set(&DataKey::PayeeList, &Vec::<Address>::new(&env));
        s.set(
            &DataKey::Day,
            &DayState {
                day: today(&env),
                spent: 0,
                strikes: 0,
            },
        );
        bump_instance(&env);
    }

    // ----------------------------------------------------------- agent ----

    /// The agent asks to pay `amount` of the vault's token to `to`.
    ///
    /// * Frozen vault -> error `Frozen` (nothing happens).
    /// * Approved payee, within both caps -> pays, returns `Paid`.
    /// * Anything else -> saves a held request, returns `Held(id)`.
    ///   A hold for an unknown payee is a tripwire strike; the 3rd strike in
    ///   a day freezes the vault (that request is still saved).
    pub fn pay(env: Env, to: Address, amount: i128, reason: String) -> PayResult {
        let mut config = load_config(&env);
        config.agent.require_auth();

        if config.frozen {
            panic_with_error!(&env, LeashError::Frozen);
        }
        if amount <= 0 {
            panic_with_error!(&env, LeashError::InvalidAmount);
        }
        if reason.len() > MAX_REASON_LEN {
            panic_with_error!(&env, LeashError::ReasonTooLong);
        }
        if to == env.current_contract_address() {
            panic_with_error!(&env, LeashError::SelfPayment);
        }

        let mut day = load_day(&env);

        // Decide whether this payment is inside the rules. Order matters:
        // an unknown payee is the most serious, so it wins.
        let hold = if !is_payee(&env, &to) {
            Some(HoldReason::UnknownPayee)
        } else if amount > config.per_tx_cap {
            Some(HoldReason::OverPerTxCap)
        } else if day.spent + amount > config.daily_cap {
            Some(HoldReason::OverDailyCap)
        } else {
            None
        };

        let result = match hold {
            None => {
                // Inside the rules: move the money now.
                transfer_out(&env, &config.token, &to, amount);
                day.spent += amount;
                Paid {
                    to: to.clone(),
                    amount,
                    reason: reason.clone(),
                }
                .publish(&env);
                PayResult::Paid
            }
            Some(hold_reason) => {
                // Outside the rules: save it for the owner instead of failing.
                let id = save_request(&env, &to, amount, &reason, hold_reason);

                if hold_reason == HoldReason::UnknownPayee {
                    day.strikes += 1;
                    if day.strikes >= TRIPWIRE_STRIKES {
                        // Tripwire: the vault freezes itself.
                        config.frozen = true;
                        env.storage().instance().set(&DataKey::Config, &config);
                        Tripped {
                            strikes: day.strikes,
                            last_to: to.clone(),
                            last_reason: reason.clone(),
                        }
                        .publish(&env);
                        Frozen { by_owner: false }.publish(&env);
                    }
                }
                PayResult::Held(id)
            }
        };

        env.storage().instance().set(&DataKey::Day, &day);
        bump_instance(&env);
        result
    }

    // ----------------------------------------------------------- owner ----

    /// Release a held request: the money moves to the payee. The owner's
    /// approval overrides the caps, but it still counts toward today's spend.
    pub fn approve(env: Env, id: u64) {
        let config = load_config(&env);
        config.owner.require_auth();

        let mut req = load_pending_request(&env, id);
        transfer_out(&env, &config.token, &req.to, req.amount);

        let mut day = load_day(&env);
        day.spent += req.amount;
        env.storage().instance().set(&DataKey::Day, &day);

        req.status = RequestStatus::Approved;
        store_request(&env, &req);
        remove_pending(&env, id);

        Approved {
            id,
            to: req.to,
            amount: req.amount,
            reason: req.reason,
        }
        .publish(&env);
        bump_instance(&env);
    }

    /// Drop a held request; no money moves.
    pub fn deny(env: Env, id: u64) {
        let config = load_config(&env);
        config.owner.require_auth();

        let mut req = load_pending_request(&env, id);
        req.status = RequestStatus::Denied;
        store_request(&env, &req);
        remove_pending(&env, id);

        Denied {
            id,
            reason: req.reason,
        }
        .publish(&env);
        bump_instance(&env);
    }

    /// Add a payee to the approved list (or change its label).
    pub fn allow(env: Env, payee: Address, label: String) {
        let config = load_config(&env);
        config.owner.require_auth();

        if label.len() > MAX_LABEL_LEN {
            panic_with_error!(&env, LeashError::LabelTooLong);
        }
        if payee == env.current_contract_address() {
            panic_with_error!(&env, LeashError::SelfPayment);
        }
        if !is_payee(&env, &payee) {
            let mut list = payee_list(&env);
            if list.len() >= MAX_PAYEES {
                panic_with_error!(&env, LeashError::TooManyPayees);
            }
            list.push_back(payee.clone());
            env.storage().instance().set(&DataKey::PayeeList, &list);
        }
        let key = DataKey::Payee(payee.clone());
        env.storage().persistent().set(&key, &label);
        bump_persistent(&env, &key);

        PayeeAllowed { payee, label }.publish(&env);
        bump_instance(&env);
    }

    /// Take a payee off the approved list.
    pub fn remove(env: Env, payee: Address) {
        let config = load_config(&env);
        config.owner.require_auth();

        if !is_payee(&env, &payee) {
            panic_with_error!(&env, LeashError::PayeeNotFound);
        }
        env.storage()
            .persistent()
            .remove(&DataKey::Payee(payee.clone()));
        let mut list = payee_list(&env);
        if let Some(i) = list.first_index_of(&payee) {
            list.remove(i);
        }
        env.storage().instance().set(&DataKey::PayeeList, &list);

        PayeeRemoved { payee }.publish(&env);
        bump_instance(&env);
    }

    /// Kill switch: `pay` refuses everything until `unfreeze`.
    pub fn freeze(env: Env) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        config.frozen = true;
        env.storage().instance().set(&DataKey::Config, &config);
        Frozen { by_owner: true }.publish(&env);
        bump_instance(&env);
    }

    /// Lift the freeze and clear today's strikes.
    pub fn unfreeze(env: Env) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        config.frozen = false;
        env.storage().instance().set(&DataKey::Config, &config);

        let mut day = load_day(&env);
        let strikes_cleared = day.strikes;
        day.strikes = 0;
        env.storage().instance().set(&DataKey::Day, &day);

        Unfrozen { strikes_cleared }.publish(&env);
        bump_instance(&env);
    }

    /// Change the caps.
    pub fn set_limits(env: Env, per_tx_cap: i128, daily_cap: i128) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        check_limits(&env, per_tx_cap, daily_cap);
        config.per_tx_cap = per_tx_cap;
        config.daily_cap = daily_cap;
        env.storage().instance().set(&DataKey::Config, &config);
        LimitsChanged {
            per_tx_cap,
            daily_cap,
        }
        .publish(&env);
        bump_instance(&env);
    }

    /// Rotate the agent key (for example if it leaked).
    pub fn set_agent(env: Env, agent: Address) {
        let mut config = load_config(&env);
        config.owner.require_auth();
        if agent == config.owner {
            panic_with_error!(&env, LeashError::OwnerIsAgent);
        }
        config.agent = agent.clone();
        env.storage().instance().set(&DataKey::Config, &config);
        AgentChanged { agent }.publish(&env);
        bump_instance(&env);
    }

    /// Take money out of the vault. Works even while frozen.
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        let config = load_config(&env);
        config.owner.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, LeashError::InvalidAmount);
        }
        transfer_out(&env, &config.token, &to, amount);
        Withdrawn { to, amount }.publish(&env);
        bump_instance(&env);
    }

    // ------------------------------------------------------------ views ----

    /// Balance, caps, spent today, strikes today, frozen flag, pending ids.
    pub fn status(env: Env) -> Status {
        let config = load_config(&env);
        let day = load_day(&env);
        let balance =
            token::Client::new(&env, &config.token).balance(&env.current_contract_address());
        Status {
            owner: config.owner,
            agent: config.agent,
            token: config.token,
            per_tx_cap: config.per_tx_cap,
            daily_cap: config.daily_cap,
            frozen: config.frozen,
            balance,
            spent_today: day.spent,
            strikes_today: day.strikes,
            pending: env
                .storage()
                .instance()
                .get(&DataKey::Pending)
                .unwrap_or(Vec::new(&env)),
        }
    }

    /// One held request, pending or decided.
    pub fn request(env: Env, id: u64) -> Request {
        env.storage()
            .persistent()
            .get(&DataKey::Request(id))
            .unwrap_or_else(|| panic_with_error!(&env, LeashError::RequestNotFound))
    }

    /// The approved payees with their labels.
    pub fn payees(env: Env) -> Vec<Payee> {
        let mut out = Vec::new(&env);
        for address in payee_list(&env).iter() {
            let label: String = env
                .storage()
                .persistent()
                .get(&DataKey::Payee(address.clone()))
                .unwrap_or(String::from_str(&env, ""));
            out.push_back(Payee { address, label });
        }
        out
    }

    /// Whether `address` is on the approved list.
    pub fn is_allowed(env: Env, address: Address) -> bool {
        is_payee(&env, &address)
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn today(env: &Env) -> u64 {
    env.ledger().timestamp() / DAY_SECONDS
}

fn check_limits(env: &Env, per_tx_cap: i128, daily_cap: i128) {
    if per_tx_cap <= 0 || daily_cap <= 0 {
        panic_with_error!(env, LeashError::InvalidLimits);
    }
}

fn load_config(env: &Env) -> Config {
    // Always present after the constructor ran.
    env.storage().instance().get(&DataKey::Config).unwrap()
}

/// Today's spending and strikes; starts fresh when the UTC day changed.
fn load_day(env: &Env) -> DayState {
    let now = today(env);
    let stored: DayState = env.storage().instance().get(&DataKey::Day).unwrap();
    if stored.day == now {
        stored
    } else {
        DayState {
            day: now,
            spent: 0,
            strikes: 0,
        }
    }
}

fn is_payee(env: &Env, address: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Payee(address.clone()))
}

fn payee_list(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::PayeeList)
        .unwrap_or(Vec::new(env))
}

/// Send `amount` of the vault's token to `to`, checking the balance first so
/// the error is clear.
fn transfer_out(env: &Env, token_addr: &Address, to: &Address, amount: i128) {
    let client = token::Client::new(env, token_addr);
    let me = env.current_contract_address();
    if client.balance(&me) < amount {
        panic_with_error!(env, LeashError::InsufficientBalance);
    }
    client.transfer(&me, to, &amount);
}

fn save_request(
    env: &Env,
    to: &Address,
    amount: i128,
    reason: &String,
    hold_reason: HoldReason,
) -> u64 {
    let s = env.storage().instance();
    let mut pending: Vec<u64> = s.get(&DataKey::Pending).unwrap_or(Vec::new(env));
    if pending.len() >= MAX_PENDING {
        panic_with_error!(env, LeashError::TooManyPending);
    }
    let id: u64 = s.get(&DataKey::NextId).unwrap_or(1);
    s.set(&DataKey::NextId, &(id + 1));

    let req = Request {
        id,
        to: to.clone(),
        amount,
        reason: reason.clone(),
        hold_reason,
        status: RequestStatus::Pending,
        created_at: env.ledger().timestamp(),
    };
    store_request(env, &req);
    pending.push_back(id);
    s.set(&DataKey::Pending, &pending);

    Held {
        id,
        to: to.clone(),
        amount,
        reason: reason.clone(),
        hold_reason,
    }
    .publish(env);
    id
}

fn store_request(env: &Env, req: &Request) {
    let key = DataKey::Request(req.id);
    env.storage().persistent().set(&key, req);
    bump_persistent(env, &key);
}

fn load_pending_request(env: &Env, id: u64) -> Request {
    let req: Request = env
        .storage()
        .persistent()
        .get(&DataKey::Request(id))
        .unwrap_or_else(|| panic_with_error!(env, LeashError::RequestNotFound));
    if req.status != RequestStatus::Pending {
        panic_with_error!(env, LeashError::RequestNotPending);
    }
    req
}

fn remove_pending(env: &Env, id: u64) {
    let s = env.storage().instance();
    let mut pending: Vec<u64> = s.get(&DataKey::Pending).unwrap_or(Vec::new(env));
    if let Some(i) = pending.first_index_of(id) {
        pending.remove(i);
    }
    s.set(&DataKey::Pending, &pending);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
