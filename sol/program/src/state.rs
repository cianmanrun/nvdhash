use crate::{check, event, tree, Address, Hash, ProgramResult, A};
use pinocchio::{
    cpi::{Seed, Signer},
    error::ProgramError,
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    Resize,
};
use pinocchio_system::{instructions::Transfer, ID as SYS};

pub const BAD: ProgramError = ProgramError::InvalidInstructionData;
pub const INVALID: ProgramError = ProgramError::InvalidAccountData;
pub type R<T> = Result<T, ProgramError>;
pub const CONFIG: u8 = 1;
pub const ASSET: u8 = 2;
pub const TREE: u8 = 3;
pub const SESSION: u8 = 4;
pub const PIN: u8 = 5;
pub const DEP: u8 = 6;
pub const PAGE: u8 = 7;
pub const METER: u8 = 8;
pub const CFG: usize = 112;
pub const HDR: usize = 80;
pub const SHORT: usize = 2712;
pub const FULL: u32 = 1 << 20;
pub const ZERO: Hash = [0; 32];

#[inline(always)]
pub fn need(ok: bool) -> ProgramResult {
    if ok {
        Ok(())
    } else {
        Err(BAD)
    }
}
#[inline(always)]
pub fn get<const N: usize>(d: &[u8], i: usize) -> [u8; N] {
    d[i..i + N].try_into().unwrap()
}
pub fn h(d: &[u8], i: usize) -> Hash {
    get(d, i)
}
pub fn u16at(d: &[u8], i: usize) -> u16 {
    u16::from_le_bytes(get(d, i))
}
pub fn u32at(d: &[u8], i: usize) -> u32 {
    u32::from_le_bytes(get(d, i))
}
pub fn u64at(d: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(get(d, i))
}
pub fn put(d: &mut [u8], i: usize, v: &[u8]) {
    d[i..i + v.len()].copy_from_slice(v)
}
pub fn add(a: u64, b: u64) -> R<u64> {
    a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow)
}
pub fn sub(a: u64, b: u64) -> R<u64> {
    a.checked_sub(b).ok_or(ProgramError::InsufficientFunds)
}
pub fn now() -> R<i64> {
    let t = Clock::get()?.unix_timestamp;
    need(t >= 0)?;
    Ok(t)
}
pub fn day() -> R<u32> {
    (now()? / 86400).try_into().map_err(|_| BAD)
}
pub fn rent(n: usize) -> R<u64> {
    Rent::get()?.try_minimum_balance(n)
}
pub fn key(a: &A, k: &[u8]) -> ProgramResult {
    need(a.address().as_ref() == k)
}
pub fn system(a: &A) -> ProgramResult {
    need(a.address() == &SYS && a.executable())
}
pub fn write(a: &A) -> ProgramResult {
    need(a.is_writable() && !a.executable())
}
pub fn sign(a: &A) -> ProgramResult {
    if a.is_signer() {
        Ok(())
    } else {
        Err(ProgramError::MissingRequiredSignature)
    }
}
pub fn empty(a: &A) -> ProgramResult {
    write(a)?;
    need(a.owned_by(&SYS) && a.is_data_empty())
}
pub fn payer(a: &A) -> ProgramResult {
    sign(a)?;
    empty(a)
}
pub fn owned(id: &Address, a: &A, tag: u8, len: usize) -> ProgramResult {
    if !a.owned_by(id)
        || a.data_len() != len
        || a.executable()
        || a.lamports() == 0
        || a.try_borrow()?.first() != Some(&tag)
    {
        return Err(INVALID);
    }
    Ok(())
}
pub fn pda(id: &Address, a: &A, seeds: &[&[u8]]) -> R<u8> {
    let (addr, bump) = Address::try_find_program_address(seeds, id).ok_or(ProgramError::InvalidSeeds)?;
    if a.address() != &addr {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(bump)
}
pub fn fund(p: &A, a: &A, n: usize) -> ProgramResult {
    let diff = rent(n)?.saturating_sub(a.lamports());
    if diff > 0 {
        Transfer { from: p, to: a, lamports: diff }.invoke()?
    }
    Ok(())
}
#[inline(never)]
pub fn create(id: &Address, p: &A, a: &A, seeds: &[&[u8]], len: usize, tag: u8) -> ProgramResult {
    empty(a)?;
    let bump = [pda(id, a, seeds)?];
    let mut list = core::array::from_fn::<_, 4, _>(|_| Seed::from(&bump));
    for (i, s) in seeds.iter().enumerate() {
        list[i] = Seed::from(*s)
    }
    let mut x = *a;
    pinocchio_system::create_account_with_minimum_balance_signed(
        &mut x,
        len,
        id,
        p,
        None,
        &[Signer::from(&list[..=seeds.len()])],
    )?;
    let mut d = x.try_borrow_mut()?;
    d.fill(0);
    d[0] = tag;
    Ok(())
}
pub fn close(a: &A, to: &A) -> ProgramResult {
    write(a)?;
    write(to)?;
    need(a.address() != to.address())?;
    let mut x = *a;
    let mut p = *to;
    x.try_borrow_mut()?.fill(0);
    p.set_lamports(add(p.lamports(), x.lamports())?);
    x.set_lamports(0);
    x.close()
}
pub fn cfg(id: &Address, a: &A) -> ProgramResult {
    pda(id, a, &[b"config"])?;
    owned(id, a, CONFIG, CFG)
}
pub fn vault(id: &Address, a: &A) -> R<u8> {
    empty(a)?;
    let bump = pda(id, a, &[b"vault"])?;
    sub(a.lamports(), rent(0)?)?;
    Ok(bump)
}
pub fn available(v: &A) -> R<u64> {
    sub(v.lamports(), rent(0)?)
}
pub fn dest(v: &A, to: &A) -> ProgramResult {
    write(to)?;
    need(to.address() != v.address() && to.address() != &SYS)
}
pub fn pay(v: &A, to: &A, amount: u64, bump: u8) -> ProgramResult {
    if amount == 0 {
        return Ok(());
    }
    dest(v, to)?;
    let b = [bump];
    let seeds = [Seed::from(b"vault"), Seed::from(&b)];
    let remain = sub(available(v)?, amount)?;
    let after = add(to.lamports(), amount)?;
    Transfer { from: v, to, lamports: amount }.invoke_signed(&[Signer::from(&seeds)])?;
    need(available(v)? == remain && to.lamports() == after)
}
pub fn asset(id: &Address, rev: &A, num: u32, m: &A, t: &A) -> R<u8> {
    need(num >= 2)?;
    pda(id, rev, &[b"asset-id", &num.to_le_bytes()])?;
    owned(id, rev, ASSET, 72)?;
    let d = rev.try_borrow()?;
    key(m, &d[8..40])?;
    key(t, &d[40..72])?;
    need(u32at(&d, 4) == num && crate::token::mint(m, t)? == d[1])?;
    Ok(d[1])
}
pub fn session(id: &Address, s: &A, p: &A, digest: &Hash) -> ProgramResult {
    write(s)?;
    pda(id, s, &[b"session", p.address().as_ref(), digest])?;
    owned(id, s, SESSION, HDR + check::SIZE)?;
    let d = s.try_borrow()?;
    key(p, &d[8..40])?;
    need(&d[40..72] == digest)
}
pub fn tree_id(id: &Address, t: &A) -> R<u32> {
    let n = t.data_len();
    need(n == SHORT || n == tree::SIZE)?;
    owned(id, t, TREE, n)?;
    let ix = u32at(&t.try_borrow()?, 4);
    pda(id, t, &[b"tree", &ix.to_le_bytes()])?;
    Ok(ix)
}
pub fn new_tree(id: &Address, p: &A, t: &A, ix: u32) -> ProgramResult {
    create(id, p, t, &[b"tree", &ix.to_le_bytes()], SHORT, TREE)?;
    fund(p, t, tree::SIZE)?;
    put(&mut (*t).clone().try_borrow_mut()?, 4, &ix.to_le_bytes());
    Ok(())
}
pub fn grow(a: &A, n: usize) -> ProgramResult {
    let old = a.data_len();
    need(n >= old && n - old <= 10240)?;
    let mut x = *a;
    x.resize(n)?;
    x.try_borrow_mut()?[old..].fill(0);
    Ok(())
}

// 固定前七项 payer / config / tree / vault / system / event authority / program。
// 跨树时把下一棵树放在末尾。满树仍保留根和未处理队列，允许独立 append。
pub struct Queue<'a> {
    pub id: &'a Address,
    p: &'a A,
    c: &'a A,
    t: &'a A,
    next: Option<&'a A>,
    pub v: &'a A,
    pub bump: u8,
    pub ev: event::Events<'a>,
    ix: u32,
}
impl<'a> Queue<'a> {
    pub fn check(id: &'a Address, a: &'a [A], n: u32) -> R<(Self, &'a [A])> {
        let [p, c, t, v, sys, e, me, rest @ ..] = a else { return Err(BAD) };
        payer(p)?;
        cfg(id, c)?;
        write(c)?;
        write(t)?;
        system(sys)?;
        let bump = vault(id, v)?;
        need(p.address() != v.address())?;
        let ev = event::Events::new(id, e, me)?;
        let ix = tree_id(id, t)?;
        need(u32at(&c.try_borrow()?, 84) == ix)?;
        let d = t.try_borrow()?;
        let count = tree::count(&d);
        let end = count.checked_add(n).ok_or(BAD)?;
        need(count <= FULL && tree::inserted(&d) <= count && end.min(FULL) - tree::inserted(&d) <= 64)?;
        let (next, rest) = if end > FULL {
            let (x, r) = rest.split_last().ok_or(BAD)?;
            let j = ix.checked_add(1).ok_or(BAD)?;
            empty(x)?;
            pda(id, x, &[b"tree", &j.to_le_bytes()])?;
            (Some(x), r)
        } else {
            (None, rest)
        };
        Ok((Self { id, p, c, t, next, v, bump, ev, ix }, rest))
    }
    pub fn note(&self, leaf: &Hash, asset: u32, day: u32, amount: u64, memo: &[u8]) -> ProgramResult {
        let (t, ix) = if tree::count(&self.t.try_borrow()?) == FULL {
            let x = self.next.ok_or(BAD)?;
            let j = self.ix.checked_add(1).ok_or(BAD)?;
            if x.is_data_empty() {
                new_tree(self.id, self.p, x, j)?;
                put(&mut (*self.c).clone().try_borrow_mut()?, 84, &j.to_le_bytes());
            }
            (x, j)
        } else {
            (self.t, self.ix)
        };
        let i = tree::count(&t.try_borrow()?) as u64;
        tree::push(&mut (*t).clone().try_borrow_mut()?, leaf)?;
        self.ev.emit(
            1,
            &[
                &ix.to_le_bytes(),
                &i.to_le_bytes(),
                leaf,
                &asset.to_le_bytes(),
                &day.to_le_bytes(),
                &amount.to_le_bytes(),
                &(memo.len() as u16).to_le_bytes(),
                memo,
            ],
        )
    }
}
