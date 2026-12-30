use pinocchio::{
    cpi::{invoke, invoke_signed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount as Meta, InstructionView},
    AccountView, Address, ProgramResult,
};
use ProgramError::InvalidAccountData as Bad;

const SPL: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN22: Address = Address::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYS: Address = Address::new_from_array([0; 32]);
const WSOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");
const WSOL22: Address = Address::from_str_const("9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP");

fn program(token: &AccountView) -> ProgramResult {
    if !token.executable() || (token.address() != &SPL && token.address() != &TOKEN22) {
        return Err(ProgramError::IncorrectProgramId);
    }
    Ok(())
}

// 只放行已知不改变原始转账量和控制权的扩展。355 字节由多签账户保留。
fn extensions(d: &[u8], token: &Address, is_mint: bool) -> ProgramResult {
    let (base, kind) = if is_mint { (82, 1) } else { (165, 2) };
    if d.len() == base {
        return Ok(());
    }
    if token != &TOKEN22 || d.len() == 355 || d.get(165) != Some(&kind) || d[base..165].iter().any(|&b| b != 0) {
        return Err(Bad);
    }
    let mut tlv = &d[166..];
    let mut seen = 0u32;
    while !tlv.is_empty() {
        if tlv.len() < 4 || tlv.starts_with(&[0, 0]) {
            return if tlv.iter().all(|&b| b == 0) { Ok(()) } else { Err(Bad) };
        }
        let id = u16::from_le_bytes([tlv[0], tlv[1]]);
        let n = u16::from_le_bytes([tlv[2], tlv[3]]) as usize;
        let value = tlv.get(4..4 + n).ok_or(Bad)?;
        match (is_mint, id, n) {
            (true, 3, 32) if value == [0; 32] => {}
            (true, 6, 1) if value == [1] => {}
            (true, 10, 52) | (true, 25, 56) => {}
            (true, 18 | 20 | 22, 64) | (true, 19, 80..) | (true, 21, 80) | (true, 23, 72) => {}
            (false, 7, 0) => {}
            (false, 8 | 11, 1) if value == [0] => {}
            _ => return Err(Bad),
        }
        if seen & (1 << id) != 0 {
            return Err(Bad);
        }
        seen |= 1 << id;
        tlv = &tlv[4 + n..];
    }
    Ok(())
}

pub fn mint(m: &AccountView, token: &AccountView) -> Result<u8, ProgramError> {
    program(token)?;
    if m.address() == &WSOL
        || m.address() == &WSOL22
        || !m.owned_by(token.address())
        || m.executable()
        || m.lamports() == 0
    {
        return Err(Bad);
    }
    let d = m.try_borrow()?;
    extensions(&d, token.address(), true)?;
    if d[0] > 1 || d[1..4] != [0; 3] || d[45] != 1 || d[46..50] != [0; 4] {
        return Err(Bad);
    }
    Ok(d[44])
}

fn address(ata: &AccountView, owner: &Address, m: &AccountView, token: &AccountView) -> ProgramResult {
    mint(m, token)?;
    let seeds = [owner.as_ref(), token.address().as_ref(), m.address().as_ref()];
    let (key, _) = Address::try_find_program_address(&seeds, &ATA).ok_or(ProgramError::InvalidSeeds)?;
    if ata.address() != &key || !ata.is_writable() || ata.executable() {
        return Err(ProgramError::InvalidArgument);
    }
    Ok(())
}

fn amount(d: &[u8]) -> Result<u64, ProgramError> {
    Ok(u64::from_le_bytes(d.get(64..72).ok_or(Bad)?.try_into().map_err(|_| Bad)?))
}

fn read(ata: &AccountView, owner: &Address, m: &AccountView, token: &AccountView) -> Result<u64, ProgramError> {
    if !ata.owned_by(token.address()) || ata.lamports() == 0 {
        return Err(Bad);
    }
    let d = ata.try_borrow()?;
    extensions(&d, token.address(), false)?;
    if &d[..32] != m.address().as_ref()
        || &d[32..64] != owner.as_ref()
        || d[108] != 1
        || d[72..76] != [0; 4]
        || d[109..113] != [0; 4]
        || d[121..133] != [0; 12]
    {
        return Err(Bad);
    }
    amount(&d)
}

pub fn balance(
    ata: &AccountView,
    owner: &Address,
    m: &AccountView,
    token: &AccountView,
) -> Result<u64, ProgramError> {
    address(ata, owner, m, token)?;
    read(ata, owner, m, token)
}

pub fn prepare(
    payer: &AccountView,
    ata: &AccountView,
    owner: &AccountView,
    m: &AccountView,
    sys: &AccountView,
    token: &AccountView,
    associated: &AccountView,
) -> ProgramResult {
    if !payer.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !payer.is_writable() || !payer.owned_by(&SYS) || !payer.is_data_empty() || payer.executable() {
        return Err(ProgramError::InvalidArgument);
    }
    if sys.address() != &SYS || !sys.executable() || associated.address() != &ATA || !associated.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    address(ata, owner.address(), m, token)?;
    // 第三方可向尚未创建的 ATA 预转 SOL，不能因此阻断开户。
    if !ata.owned_by(&SYS) || !ata.is_data_empty() {
        read(ata, owner.address(), m, token)?;
    }
    Ok(())
}

pub fn create(
    payer: &AccountView,
    ata: &AccountView,
    owner: &AccountView,
    m: &AccountView,
    sys: &AccountView,
    token: &AccountView,
    associated: &AccountView,
) -> ProgramResult {
    prepare(payer, ata, owner, m, sys, token, associated)?;
    if !ata.is_data_empty() {
        return Ok(());
    }
    let accounts = [
        Meta::writable_signer(payer.address()),
        Meta::writable(ata.address()),
        Meta::readonly(owner.address()),
        Meta::readonly(m.address()),
        Meta::readonly(sys.address()),
        Meta::readonly(token.address()),
    ];
    let ix = InstructionView { program_id: &ATA, accounts: &accounts, data: &[1] };
    invoke(&ix, &[payer, ata, owner, m, sys, token])?;
    read(ata, owner.address(), m, token)?;
    Ok(())
}

pub fn transfer(
    from: &AccountView,
    to: &AccountView,
    authority: &AccountView,
    m: &AccountView,
    token: &AccountView,
    qty: u64,
    decimals: u8,
    signers: &[Signer],
) -> ProgramResult {
    program(token)?;
    if qty == 0 || from.address() == to.address() || !from.is_writable() || !to.is_writable() {
        return Err(ProgramError::InvalidArgument);
    }
    if signers.is_empty() && !authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let raw = |a: &AccountView| amount(&a.try_borrow()?[..]);
    let debit = raw(from)?.checked_sub(qty).ok_or(ProgramError::InsufficientFunds)?;
    let credit = raw(to)?.checked_add(qty).ok_or(ProgramError::ArithmeticOverflow)?;
    let accounts = [
        Meta::writable(from.address()),
        Meta::readonly(m.address()),
        Meta::writable(to.address()),
        Meta::readonly_signer(authority.address()),
    ];
    let mut data = [0; 10];
    data[0] = 12;
    data[1..9].copy_from_slice(&qty.to_le_bytes());
    data[9] = decimals;
    let ix = InstructionView { program_id: token.address(), accounts: &accounts, data: &data };
    invoke_signed(&ix, &[from, m, to, authority], signers)?;
    if raw(from)? != debit || raw(to)? != credit {
        return Err(Bad);
    }
    Ok(())
}
