//! selora-swap (pinocchio 0.12). Same account slice for price, buy and sell.
//! ```text
//! price(venue: u8, a: &[AccountView]) -> Result<u128, ProgramError>
//! swap(venue: u8, buy: bool, amount_in: u64, a: &[AccountView], signers: &[Signer]) -> Result<u64, ProgramError>
//! ```
//! buy = SOL -> base. Raw units. Price = floor(effective_lamports * 10^12 / base).
//! Pass only the Vault PDA signer (`[b"vault", &[bump]]`). Caller MUST bind `a[0]` to
//! order.pool, `a[1]/a[5]` to the registered asset, `a[2]` to the system Vault PDA,
//! `a[4]` to the session payer, and enforce minOut on net. Vault base ATA must exist.
//! `*` = writable, `+` = outer signer. Keep duplicate keys (e.g. 5 and 7).
//! The payer fronts WSOL rent and covers initial Pump volume rent and
//! PumpSwap pool expansion. Use the first applicable recipient in Global.
//! A completed curve returns Custom(14001). Never change a proven pool.
//!
//! | index | 1 pump (28) | 2 PumpSwap (19) | 3 Raydium CPMM (17) |
//! |---|---|---|---|
//! |0|bonding curve*|pool*|pool*|
//! |1|base mint|base mint|base mint|
//! |2|Vault*|Vault*|Vault*|
//! |3|Vault base ATA*|Vault base ATA*|Vault base ATA*|
//! |4|payer*+|payer*+|payer*+|
//! |5|base token program|base token program|base token program|
//! |6|WSOL mint|WSOL mint|WSOL mint|
//! |7|SPL Token|SPL Token|SPL Token|
//! |8|System|System|System|
//! |9|Associated Token|Associated Token|Associated Token|
//! |10|Vault WSOL ATA* (address only)|Vault WSOL ATA*|Vault WSOL ATA*|
//! |11|pump program|PumpSwap program|CPMM program|
//! |12|global|global config|authority|
//! |13|fee recipient*|pool base vault*|amm config|
//! |14|fee WSOL ATA*|pool WSOL vault*|pool base vault*|
//! |15|buyback recipient*|user volume*|pool WSOL vault*|
//! |16|buyback WSOL ATA*|fee config|observation*|
//! |17|curve base ATA*|buyback WSOL ATA*||
//! |18|curve WSOL ATA*|event authority||
//! |19|creator vault*|||
//! |20|creator vault WSOL ATA*|||
//! |21|sharing config|||
//! |22|global volume|||
//! |23|user volume*|||
//! |24|user volume WSOL ATA*|||
//! |25|fee config|||
//! |26|fee program|||
//! |27|event authority|||
//!
//! ```text
//! accounts.mjs exports accounts(mint, {programId, payer, venue?, pool?, rpc?})
//! -> Promise<{venue, pool, accounts: {pubkey,isSigner,isWritable}[], price,
//! reserves: {base,quote,virtualQuote}}>. Keys are base58 strings, amounts bigint.
//! ```
//! quote already includes the signed virtualQuote adjustment.
//! rpc(method, params) returns the JSON-RPC result. Without programId/payer,
//! discovery returns a quote with unresolved public keys, never sign that template.
#![no_std]

use pinocchio::{cpi::Signer, error::ProgramError, AccountView};

pub const CASHBACK: ProgramError = ProgramError::Custom(14002);
pub const RESERVES: ProgramError = ProgramError::Custom(14003);
pub const COMPLETE: ProgramError = ProgramError::Custom(14001);

pub fn price(venue: u8, a: &[AccountView]) -> Result<u128, ProgramError> {
    market::price(venue, a)
}

pub fn swap(venue: u8, buy: bool, amount_in: u64, a: &[AccountView], signers: &[Signer]) -> Result<u64, ProgramError> {
    trade::swap(venue, buy, amount_in, a, signers)
}

mod market;
mod trade;
