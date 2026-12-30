use crate::{
    market::{tokens, validate},
    AccountView as A, ProgramError as E, Signer,
};
use pinocchio::{
    cpi::invoke_signed_with_bounds,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    ProgramResult,
};
use pinocchio_system::instructions::Transfer;

const BUY: [u8; 8] = [194, 171, 28, 70, 104, 77, 91, 47];
const SELL: [u8; 8] = [93, 246, 130, 60, 231, 233, 64, 178];
const EXACT_IN: [u8; 8] = [143, 190, 90, 218, 196, 30, 51, 222];
const CURVE_BUY: &[u8] =
    &[12, 1, 6, 5, 7, 9, 13, 14, 15, 16, 0, 17, 18, 2, 3, 10, 19, 20, 21, 22, 23, 24, 25, 26, 8, 27, 11];
const CURVE_SELL: &[u8] =
    &[12, 1, 6, 5, 7, 9, 13, 14, 15, 16, 0, 17, 18, 2, 3, 10, 19, 20, 21, 23, 24, 25, 26, 8, 27, 11];
const AMM: &[u8] = &[0, 2, 12, 1, 6, 3, 10, 13, 14, 5, 7, 8, 15, 16, 17, 18, 11];
const RAY_BUY: &[u8] = &[2, 12, 13, 0, 10, 3, 15, 14, 7, 5, 6, 1, 16];
const RAY_SELL: &[u8] = &[2, 12, 13, 0, 3, 10, 14, 15, 5, 7, 1, 6, 16];

#[inline(never)]
fn call(
    a: &[A],
    program: usize,
    order: &[u8],
    writable: &[u8],
    signer: u8,
    data: &[u8],
    seeds: &[Signer],
) -> ProgramResult {
    const N: usize = 27;
    let mut meta = core::array::from_fn::<_, N, _>(|_| InstructionAccount::readonly(a[0].address()));
    let mut views = [&a[0]; N];
    for (i, &pos) in order.iter().enumerate() {
        let x = &a[pos as usize];
        let w = writable.contains(&pos);
        meta[i] = InstructionAccount::new(x.address(), w, pos == signer);
        views[i] = x;
    }
    let ix = InstructionView { program_id: a[program].address(), accounts: &meta[..order.len()], data };
    invoke_signed_with_bounds::<N, _>(&ix, &views[..order.len()], seeds)
}

fn transfer(from: &A, to: &A, lamports: u64, seeds: &[Signer]) -> ProgramResult {
    if lamports == 0 {
        return Ok(());
    }
    Transfer { from, to, lamports }.invoke_signed(seeds)
}

fn open(a: &[A], spend: u64, seeds: &[Signer]) -> Result<u64, E> {
    let payer = a[4].lamports();
    call(a, 9, &[4, 10, 2, 6, 8, 7], &[4, 10], 4, &[1], &[])?;
    let rent = payer.checked_sub(a[4].lamports()).ok_or(E::ArithmeticOverflow)?;
    if spend > 0 {
        transfer(&a[2], &a[10], spend, seeds)?;
        call(a, 7, &[10], &[10], 255, &[17], &[])?;
    }
    if tokens(&a[10], &a[6], &a[2])? < spend {
        return Err(E::InvalidAccountData);
    }
    Ok(rent)
}

fn layout(venue: u8, buy: bool) -> (&'static [u8], &'static [u8]) {
    match venue {
        1 => (if buy { CURVE_BUY } else { CURVE_SELL }, &[0, 2, 3, 10, 13, 14, 15, 16, 17, 18, 19, 20, 23, 24]),
        2 => (AMM, &[0, 2, 3, 10, 13, 14, 15, 17]),
        _ => (if buy { RAY_BUY } else { RAY_SELL }, &[0, 3, 10, 14, 15, 16]),
    }
}

pub fn swap(venue: u8, buy: bool, n: u64, a: &[A], seeds: &[Signer]) -> Result<u64, E> {
    if n == 0 || seeds.len() != 1 {
        return Err(E::InvalidArgument);
    }
    let (order, writable) = layout(venue, buy);
    validate(venue, a, writable)?;
    let mut data = [0u8; 25];
    data[..8].copy_from_slice(if venue == 3 {
        &EXACT_IN
    } else if buy {
        &BUY
    } else {
        &SELL
    });
    data[8..16].copy_from_slice(&n.to_le_bytes());
    data[16] = 1; // 外层按扣费后实收检查 minOut，内层只要求非零。
    let len = if venue == 1 && buy { 25 } else { 24 }; // partial_fill = false

    let (vault, payer) = (&a[2], &a[4]);
    let sol = vault.lamports();
    let amount = || tokens(&a[3], &a[1], vault);
    let base = amount()?;
    if (!buy && base < n) || (buy && sol.saturating_sub(Rent::get()?.try_minimum_balance(0)?) < n) {
        return Err(E::InsufficientFunds);
    }
    let original = a[10].lamports();
    let rent = if venue == 1 { 0 } else { open(a, if buy { n } else { 0 }, seeds)? };
    let volume = &a[if venue == 1 { 23 } else { 15 }];
    let before = (volume.lamports(), a[0].lamports());
    // Vault 恰好只够本单时，也不让首笔 volume 租金挤占本金。
    let advance = if venue != 3 && volume.is_data_empty() {
        let r = Rent::get()?;
        let free = sol.saturating_sub(r.try_minimum_balance(0)?).saturating_sub(if buy { n } else { 0 });
        r.try_minimum_balance(137)?.saturating_sub(before.0).saturating_sub(free)
    } else {
        0
    };
    transfer(payer, vault, advance, &[])?;
    call(a, 11, order, writable, 2, &data[..len], seeds)?;
    if venue != 1 {
        // Token CloseAccount 的 destination 和 authority 是同一 Vault。
        call(a, 7, &[10, 2, 2], &[10, 2], 2, &[9], seeds)?;
        transfer(vault, payer, rent, seeds)?;
        // 任何人都能预存 SOL 或先建 ATA。关户后将旧款原址隔离，既不阻断也不计入实收。
        transfer(vault, &a[10], original, seeds)?;
    }
    if venue != 3 {
        // Pump 会向 user 收首笔 volume 账户租金，PumpSwap 还可能扩容旧池；
        // 逐项按真实增加额由 payer 补还，避免从其他人的池余额垫资。
        let mut cost =
            volume.lamports().min(Rent::get()?.try_minimum_balance(volume.data_len())?).saturating_sub(before.0);
        if venue == 2 {
            cost = cost.checked_add(a[0].lamports().saturating_sub(before.1)).ok_or(E::ArithmeticOverflow)?;
        }
        if cost >= advance {
            transfer(payer, vault, cost - advance, &[])?;
        } else {
            transfer(vault, payer, advance - cost, seeds)?;
        }
    }
    let after = amount()?;
    let out = if buy {
        let spent = sol.checked_sub(vault.lamports()).ok_or(E::InvalidAccountData)?;
        if spent == 0 || spent > n {
            return Err(E::InvalidAccountData);
        }
        after.checked_sub(base)
    } else {
        if base.checked_sub(after) != Some(n) {
            return Err(E::InvalidAccountData);
        }
        vault.lamports().checked_sub(sol)
    };
    out.filter(|x| *x > 0).ok_or(E::InvalidAccountData)
}
