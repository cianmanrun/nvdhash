#![no_std]

mod intel;
mod tdx;
use pinocchio::{
    cpi::{Seed, Signer},
    error::ProgramError,
    sysvars::{
        clock::Clock,
        instructions::{Instructions, IntrospectedInstruction},
        Sysvar,
    },
    AccountView as A, Address, ProgramResult,
};
use pinocchio_system::ID as SYS;
use solana_define_syscall::definitions::{sol_log_compute_units_, sol_sha256, sol_sha512};

pinocchio::program_entrypoint!(process, 6);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

type Hash = [u8; 32];
const BAD: ProgramError = ProgramError::InvalidInstructionData;
const R1: [u8; 32] = [
    6, 146, 13, 236, 47, 234, 113, 181, 183, 35, 129, 77, 116, 45, 169, 3, 28, 131, 231, 95, 219, 121,
    93, 86, 142, 117, 71, 128, 32, 0, 0, 0,
];
const HEADER: usize = 200;
const RECORD: usize = 229;
const fn hex<const N: usize>(s: &[u8]) -> [u8; N] {
    const fn val(c: u8) -> u8 {
        match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            _ => panic!(),
        }
    }
    assert!(s.len() == 2 * N);
    let mut out = [0; N];
    let mut i = 0;
    while i < N {
        out[i] = val(s[i * 2]) * 16 + val(s[i * 2 + 1]);
        i += 1;
    }
    out
}
fn need(ok: bool, code: u32) -> ProgramResult {
    if ok {
        Ok(())
    } else {
        Err(ProgramError::Custom(code))
    }
}
fn u16at(d: &[u8], i: usize) -> usize {
    u16::from_le_bytes([d[i], d[i + 1]]) as usize
}
#[inline(never)]
fn sha(parts: &[&[u8]]) -> Hash {
    let mut h = [0; 32];
    unsafe {
        sol_sha256(parts.as_ptr().cast(), parts.len() as u64, h.as_mut_ptr());
    }
    h
}
fn meter() {
    unsafe {
        sol_log_compute_units_();
    }
}

#[inline(never)]
fn create(id: &Address, p: &A, a: &A, sys: &A, seeds: &[&[u8]], len: usize) -> ProgramResult {
    need(
        p.is_signer()
            && p.is_writable()
            && p.owned_by(&SYS)
            && p.is_data_empty()
            && sys.address() == &SYS
            && sys.executable()
            && a.is_writable(),
        1,
    )?;
    need(a.owned_by(&SYS) && a.is_data_empty(), 2)?;
    let (key, bump) = Address::try_find_program_address(seeds, id).ok_or(BAD)?;
    need(a.address() == &key, 3)?;
    let bump = [bump];
    let mut list = core::array::from_fn::<_, 4, _>(|_| Seed::from(&bump));
    for (i, seed) in seeds.iter().enumerate() {
        list[i] = Seed::from(*seed);
    }
    let mut account = *a;
    pinocchio_system::create_account_with_minimum_balance_signed(
        &mut account,
        len,
        id,
        p,
        None,
        &[Signer::from(&list[..=seeds.len()])],
    )?;
    account.try_borrow_mut()?.fill(0);
    Ok(())
}
fn refund(p: &A, a: &A) -> ProgramResult {
    let (mut payer, mut account) = (*p, *a);
    need(p.is_writable() && p.address() != a.address(), 1)?;
    account.try_borrow_mut()?.fill(0);
    payer.set_lamports(payer.lamports().checked_add(account.lamports()).ok_or(BAD)?);
    account.set_lamports(0);
    account.close()
}

// r1 只读本条指令内的三个固定区段。拒绝未被预编译覆盖的尾巴、跨指令偏移和 CPI。
fn require_r1<T: core::ops::Deref<Target = [u8]>>(
    id: &Address,
    list: &Instructions<T>,
    prev: &IntrospectedInstruction,
    key: &[u8],
    msg: &[u8],
    sig: Option<&[u8]>,
) -> ProgramResult {
    let d = prev.get_instruction_data();
    need(
        list.get_instruction_relative(0)?.get_program_id() == id
            && prev.get_program_id().as_ref() == R1
            && prev.num_account_metas() == 0
            && d.len() == 113 + msg.len()
            && d[..12] == [1, 0, 49, 0, 255, 255, 16, 0, 255, 255, 113, 0]
            && u16at(d, 12) == msg.len()
            && d[14..16] == [255, 255],
        20,
    )?;
    need(&d[16..49] == key && &d[113..] == msg, 21)?;
    if let Some(raw) = sig {
        need(tdx::same_signature(raw, &d[49..113]), 22)?;
    }
    Ok(())
}
#[inline(never)]
fn finish(id: &Address, p: &A, a: &A, rest: &[A]) -> ProgramResult {
    let [s, r, sys, ix] = rest else { return Err(BAD) };
    intel::check(id, s)?;
    let snap = s.try_borrow()?;
    let now = Clock::get()?.unix_timestamp;
    intel::valid(&snap, now, true)?;
    intel::identity(id, ix, &snap, false)?;
    let b = a.try_borrow()?;
    need(b[0] == 3 && &b[3..35] == s.address().as_ref(), 4)?;
    let q = &b[HEADER..];
    need(b[148..180] == tdx::COMPOSE && b[180..200] == tdx::APP, 41)?;
    need(b[147] == 15 && b[99..147] == q[520..568], 40)?;
    create(id, p, r, sys, &[b"machine", &b[67..99], &b[148..180]], RECORD)?;
    let mut record = *r;
    let mut out = record.try_borrow_mut()?;
    out[0] = 1;
    out[1..33].copy_from_slice(&b[67..99]);
    out[33..85].copy_from_slice(&b[148..200]);
    out[85..117].copy_from_slice(&tdx::BOOT);
    out[117..125].copy_from_slice(&now.to_le_bytes());
    out[125..157].copy_from_slice(s.address().as_ref());
    out[157..189].copy_from_slice(&sha(&[q]));
    out[189..197].copy_from_slice(&snap[147..155]);
    out[197..229].copy_from_slice(&snap[163..195]);
    Ok(())
}
fn process(id: &Address, accounts: &mut [A], data: &[u8]) -> ProgramResult {
    let (&op, d) = data.split_first().ok_or(BAD)?;
    let accounts = &*accounts;
    if matches!(op, 0 | 8 | 9) {
        return intel::process(id, accounts, op, d);
    }
    let [p, a, rest @ ..] = accounts else { return Err(BAD) };
    if op == 1 {
        let [sys] = rest else { return Err(BAD) };
        need(d.len() >= 2 && (1300..=8000).contains(&u16at(d, 0)) && d.len() - 2 <= u16at(d, 0), 5)?;
        create(id, p, a, sys, &[b"stage", p.address().as_ref()], HEADER + u16at(d, 0))?;
        let mut account = *a;
        let mut b = account.try_borrow_mut()?;
        b[0] = 1;
        b[1..3].copy_from_slice(&((d.len() - 2) as u16).to_le_bytes());
        b[HEADER..HEADER + d.len() - 2].copy_from_slice(&d[2..]);
        b[35..67].copy_from_slice(p.address().as_ref());
        return Ok(());
    }
    need(
        a.is_writable()
            && a.owned_by(id)
            && a.data_len() >= HEADER + 1300
            && p.is_signer()
            && &a.try_borrow()?[35..67] == p.address().as_ref(),
        1,
    )?;
    match (op, rest) {
        (6, _) if d.is_empty() => {
            finish(id, p, a, rest)?;
            refund(p, a)
        }
        (7, []) if d.is_empty() => refund(p, a),
        _ => {
            let mut account = *a;
            let mut b = account.try_borrow_mut()?;
            let (h, q) = b.split_at_mut(HEADER);
            match (op, h[0], rest) {
                (2, 1, []) => {
                    let off = u16at(h, 1);
                    need(d.len() > 2 && u16at(d, 0) == off && off + d.len() - 2 <= q.len(), 6)?;
                    let end = off + d.len() - 2;
                    q[off..end].copy_from_slice(&d[2..]);
                    h[1..3].copy_from_slice(&(end as u16).to_le_bytes());
                }
                (3, 1, [s, sysvar]) if d.is_empty() => {
                    need(u16at(h, 1) == q.len(), 6)?;
                    intel::check(id, s)?;
                    let snap = s.try_borrow()?;
                    intel::valid(&snap, Clock::get()?.unix_timestamp, false)?;
                    tdx::qe(id, sysvar, q, &snap)?;
                    h[3..35].copy_from_slice(s.address().as_ref());
                    h[0] = 2;
                }
                (4, 2, [s, sysvar]) if d.len() == 96 => {
                    need(&h[3..35] == s.address().as_ref(), 4)?;
                    intel::check(id, s)?;
                    tdx::quote(id, sysvar, q, d)?;
                    need(d[64..] == s.try_borrow()?[163..195], 33)?;
                    h[67..99].copy_from_slice(&d[..32]);
                    h[0] = 3;
                }
                (5, 3, []) if !d.is_empty() => tdx::events(h, d)?,
                _ => return Err(ProgramError::Custom(4)),
            }
            Ok(())
        }
    }
}
