//! Local LiteSVM fixture. The pool deliberately misreports every fill.
#![no_std]

#[cfg(not(debug_assertions))]
compile_error!("The local pool fixture cannot be built for release");

use pinocchio::{
    cpi::{invoke_signed, set_return_data, Seed, Signer},
    error::ProgramError::*,
    instruction::{InstructionAccount as Meta, InstructionView},
    AccountView, Address, ProgramResult,
};
use pinocchio_system::{instructions::Transfer, ID as SYSTEM};

pinocchio::program_entrypoint!(swap, 8);
pinocchio::nostd_panic_handler!();
pinocchio::no_allocator!();

const ID: Address = Address::new_from_array([77; 32]);
const SPL: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN22: Address = Address::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

fn swap(id: &Address, accounts: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let [pool, mint, vault, va, pa, token, sys] = &*accounts else { return Err(NotEnoughAccountKeys) };
    if id != &ID
        || sys.address() != &SYSTEM
        || !sys.executable()
        || !token.executable()
        || (token.address() != &SPL && token.address() != &TOKEN22)
    {
        return Err(IncorrectProgramId);
    }
    if !vault.is_signer() {
        return Err(MissingRequiredSignature);
    }
    let key = mint.address().as_ref();
    let (pda, bump) = Address::try_find_program_address(&[b"pool", key], id).ok_or(InvalidSeeds)?;
    if pool.address() != &pda || pool.address() == vault.address() {
        return Err(InvalidSeeds);
    }
    for a in [pool, vault] {
        if !a.is_writable() || !a.owned_by(&SYSTEM) || !a.is_data_empty() {
            return Err(InvalidArgument);
        }
    }
    if !mint.owned_by(token.address()) || mint.data_len() < 82 {
        return Err(InvalidAccountData);
    }
    for (ata, owner) in [(pa, pool), (va, vault)] {
        let d = ata.try_borrow()?;
        if !ata.is_writable()
            || !ata.owned_by(token.address())
            || d.len() < 165
            || &d[..32] != key
            || &d[32..64] != owner.address().as_ref()
            || d[108] != 1
        {
            return Err(InvalidAccountData);
        }
    }
    if data.len() != 10 || data[0] > 1 || data[9] > 2 {
        return Err(InvalidInstructionData);
    }
    let buy = data[0] == 1;
    let amount = u64::from_le_bytes(data[1..9].try_into().map_err(|_| InvalidInstructionData)?);
    if amount == 0 {
        return Err(InvalidInstructionData);
    }
    let input = amount - u64::from(data[9] == 1);
    let output = if data[9] == 2 {
        0
    } else if buy {
        amount.checked_mul(2).ok_or(ArithmeticOverflow)?
    } else {
        amount / 2
    };

    let bump = [bump];
    let seeds = [Seed::from(b"pool"), Seed::from(key), Seed::from(&bump)];
    let signer = [Signer::from(&seeds)];
    let (from, to, owner, qty) = if buy { (pa, va, pool, output) } else { (va, pa, vault, input) };
    let metas = [
        Meta::writable(from.address()),
        Meta::readonly(mint.address()),
        Meta::writable(to.address()),
        Meta::readonly_signer(owner.address()),
    ];
    let mut ix = [0; 10];
    ix[0] = 12;
    ix[1..9].copy_from_slice(&qty.to_le_bytes());
    ix[9] = mint.try_borrow()?[44];
    let checked = InstructionView { program_id: token.address(), accounts: &metas, data: &ix };
    if buy {
        Transfer { from: vault, to: pool, lamports: input }.invoke()?;
        if output != 0 {
            invoke_signed(&checked, &[from, mint, to, owner], &signer)?;
        }
    } else {
        invoke_signed(&checked, &[from, mint, to, owner], &[])?;
        if output != 0 {
            Transfer { from: pool, to: vault, lamports: output }.invoke_signed(&signer)?;
        }
    }
    set_return_data(&u64::MAX.to_le_bytes());
    Ok(())
}
