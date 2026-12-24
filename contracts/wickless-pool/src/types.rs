use soroban_sdk::{contracterror, contracttype, Address, BytesN, Env, String, Symbol, Vec};

// Protocol 30 live Testnet TTL guardrails (min_persistent_ttl = ~7 days; max = ~180 days)
pub const TTL_THRESHOLD: u32 = 518_400; // ~30 days
pub const TTL_EXTEND_TO: u32 = 2_592_000; // ~150 days

pub const BPS_DENOM: i128 = 10_000;
#[allow(dead_code)]
pub const PRICE_SCALE: i128 = 10_000_000; // 1e7 fixed-point USD price
pub const VIRTUAL_SHARES: i128 = 1_000;
pub const VIRTUAL_ASSETS: i128 = 1_000;
pub const MAX_EXPOSURE_BPS: i128 = 8_000; // 80% hard OI / exposure cap vs LP pool
pub const ANOMALY_LOSS_BPS: i128 = 800; // 8% 10-minute pool loss pause guard
pub const ANOMALY_WINDOW_SEC: u64 = 600;
pub const ANOMALY_COOLDOWN_SEC: u64 = 300;
pub const REFUND_GRACE_SEC: u64 = 86_400; // 24h fallback refund if unresolved

pub const PQ_VAULT_CONTEXT: &[u8] = b"WICKLESS-V1-PQ-VAULT";
pub const PQ_DISPUTE_CONTEXT: &[u8] = b"WICKLESS-V1-PQ-DISPUTE";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Paused = 3,
    InvalidAmount = 4,
    InvalidLeverage = 5,
    DuplicateSymbol = 6,
    TokenNotFound = 7,
    ExposureCapExceeded = 8,
    InsufficientPoolLiquidity = 9,
    InsufficientShares = 10,
    OracleStale = 11,
    OracleDivergence = 12,
    OracleUnavailable = 13,
    AnomalyPauseTriggered = 14,
    VaultLocked = 15,
    InvalidPostQuantumSig = 16,
    PredictionNotFound = 17,
    InvalidOutcomeCount = 18,
    PredictionClosed = 19,
    PredictionNotExpired = 20,
    PredictionAlreadyResolved = 21,
    PredictionNotResolved = 22,
    NothingToClaim = 23,
    ProposalAlreadyExists = 24,
    NoActiveProposal = 25,
    ChallengeWindowActive = 26,
    ChallengeWindowClosed = 27,
    PredictionNotDisputed = 28,
    RefundNotReady = 29,
    DuplicateReferee = 30,
    InvalidMuxTarget = 31,
    Unauthorized = 32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PredictionKind {
    PriceBinary = 0,
    PriceRange = 1,
    EventOptimistic = 2,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct OracleEndpoints {
    pub reflector_cex: Address,
    pub reflector_pulse: Address,
    pub reflector_fx: Address,
    pub redstone_btc: Address,
    pub redstone_eth: Address,
    pub use_live_oracles: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PoolConfig {
    pub token: Address,
    pub admin: Address,
    pub pq_referees: Vec<BytesN<1952>>,
    pub oracles: OracleEndpoints,
    pub max_spread_bps: i128,
    pub max_stale_sec: u64,
    pub base_fee_bps: i128,
    pub bond_amount: i128,
    pub challenge_window_sec: u64,
    pub paused: bool,
    pub anomaly_until: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PoolState {
    pub lp_xlm: i128,
    pub lp_total_shares: i128,
    pub fee_reserve_xlm: i128,
    pub ema_depth_xlm: i128,
    pub ema_depth_ts: u64,
    pub peak_lp_xlm_10m: i128,
    pub peak_lp_ts: u64,
    pub total_bucket_xlm: i128,
    pub total_exposure_xlm: i128,
    pub total_prediction_xlm: i128,
    pub total_bonds_xlm: i128,
    pub next_bucket_id: u32,
    pub next_prediction_id: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct LeverageBucket {
    pub id: u32,
    pub name: Symbol,
    pub asset: Symbol,
    pub target_lev: i128,
    pub is_coin_margined: bool,
    pub bucket_xlm: i128,
    pub total_shares: i128,
    pub last_price_e7: i128,
    pub ema_price_e7: i128,
    pub last_update_ts: u64,
    pub cumulative_fees_xlm: i128,
    pub rebalance_count: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PredictionMarket {
    pub id: u32,
    pub title: String,
    pub kind: PredictionKind,
    pub asset: Symbol,
    pub thresholds_e7: Vec<i128>,
    pub outcome_count: u32,
    pub expiry_ts: u64,
    pub outcome_stakes: Vec<i128>,
    pub total_staked_xlm: i128,
    pub fee_xlm: i128,
    pub resolved: bool,
    pub cancelled: bool,
    pub winning_outcome: u32,
    pub resolved_price_e7: i128,
    pub proposal_active: bool,
    pub proposed_outcome: u32,
    pub proposer: Address,
    pub proposer_bond: i128,
    pub proposal_ts: u64,
    pub disputed: bool,
    pub challenger: Address,
    pub challenger_bond: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PqVaultLock {
    pub pq_pk: BytesN<1952>,
    pub locked: bool,
    pub nonce: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct OracleQuote {
    pub median_price_e7: i128,
    pub spread_bps: i128,
    pub sources_used: u32,
    pub latest_ts: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct StressReplayResult {
    pub start_price_e7: i128,
    pub crash_price_e7: i128,
    pub classic_5x_pnl_bps: i128,
    pub classic_5x_liquidated: bool,
    pub wickless_3x_nav_bps: i128,
    pub wickless_liquidated: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    State,
    LpShares(Address),
    MuxLpTotal(u64),
    Bucket(u32),
    SymbolBucket(Symbol),
    BucketShares(u32, Address),
    Prediction(u32),
    PredictionBet(u32, Address, u32),
    PredictionClaimed(u32, Address),
    PqVault(Address),
    TestPrice(Symbol),
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn set_persistent<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &DataKey,
    val: &T,
) {
    env.storage().persistent().set(key, val);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}
