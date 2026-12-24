#![no_std]
use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct WicklessPool;

#[contractimpl]
impl WicklessPool {
    pub fn version(_env: Env) -> u32 {
        30
    }
}
