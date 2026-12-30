#![no_std]

mod check;
mod event;
mod ix;
mod meter;
mod spend;
mod state;
mod token;
mod tree;
// swap 的公开入口在执行时才做完整校验。这里先复用同一份校验源码，在记 nf 之前拒绝错误账户。
#[cfg(not(feature = "test-pool"))]
use pinocchio::{error::ProgramError, AccountView};
#[cfg(not(feature = "test-pool"))]
use selora_swap::{CASHBACK, COMPLETE, RESERVES};
#[cfg(not(feature = "test-pool"))]
mod preflight {
    include!("../../swap/src/market.rs");
}
use pinocchio::{AccountView as A, Address, ProgramResult};
use solana_define_syscall::definitions::sol_keccak256;

pinocchio::program_entrypoint!(process, 64);
pinocchio::default_allocator!();
pinocchio::nostd_panic_handler!();

pub type Hash = [u8; 32];

#[inline(never)]
fn hash(v: &[&[u8]]) -> Hash {
    let mut h = [0; 32];
    unsafe {
        sol_keccak256(v.as_ptr().cast(), v.len() as u64, h.as_mut_ptr());
    }
    h
}

fn process(id: &Address, a: &mut [A], data: &[u8]) -> ProgramResult {
    use state::*;
    let (&op, d) = data.split_first().ok_or(BAD)?;
    match op {
        0 => ix::init(id, a, d),
        1 => ix::register(id, a, d),
        2 => ix::deposit(id, a, d),
        3 | 4 | 14 => ix::session(id, a, op, d),
        5..=7 => spend::finish(id, a, op, d),
        8 | 9 => meter::settle(id, a, op, d),
        10 => ix::append(id, a, d),
        11 | 12 => ix::pin(id, a, op, d),
        13 => ix::admin(id, a, d),
        83 => event::receive(id, a, data),
        #[cfg(feature = "test-pool")]
        240..=242 => ix::measure(op, d),
        _ => Err(BAD),
    }
}
