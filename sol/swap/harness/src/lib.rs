#![no_std]

use pinocchio::{
    cpi::{set_return_data, Seed, Signer},
    error::ProgramError,
    AccountView, Address, ProgramResult,
};

pinocchio::program_entrypoint!(process, 32);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

// Only for LiteSVM. Emulate the caller's pool, asset, Vault and payer bindings.
fn process(id: &Address, a: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let bad = ProgramError::InvalidInstructionData;
    if d.len() != 106 || a.len() < 5 {
        return Err(bad);
    }
    let (vault, bump) = Address::find_program_address(&[b"vault"], id);
    if a[0].address().as_ref() != &d[10..42]
        || a[1].address().as_ref() != &d[42..74]
        || a[2].address() != &vault
        || a[4].address().as_ref() != &d[74..106]
    {
        return Err(bad);
    }
    if d[1] == 2 {
        set_return_data(&selora_swap::price(d[0], a)?.to_le_bytes());
    } else {
        let b = [bump];
        let seeds = [Seed::from(b"vault".as_slice()), Seed::from(&b)];
        let n = u64::from_le_bytes(d[2..10].try_into().unwrap());
        let out = selora_swap::swap(d[0], d[1] == 1, n, a, &[Signer::from(&seeds)])?;
        set_return_data(&out.to_le_bytes());
    }
    Ok(())
}
