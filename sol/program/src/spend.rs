use crate::{check, hash, meter, state::*, token, tree, Address, Hash, ProgramResult, A};
use pinocchio::cpi::{Seed, Signer};
#[path = "trade.rs"]
mod trade;

fn bucket(n: &Hash) -> [u8; 2] {
    (u16::from_be_bytes([n[0], n[1]]) >> 6).to_le_bytes()
}
#[inline(never)]
fn unused(id: &Address, a: &A, n: &Hash) -> ProgramResult {
    let k = bucket(n);
    pda(id, a, &[b"nf", &k])?;
    write(a)?;
    if a.is_data_empty() {
        return empty(a);
    }
    let len = a.data_len();
    need(len >= 24 && len % 16 == 8)?;
    owned(id, a, PAGE, len)?;
    let d = a.try_borrow()?;
    need(d[2..4] == k)?;
    let (lo, hi) = (u64at(n, 0), u64at(n, 8));
    for row in d[8..].chunks_exact(16) {
        if u64at(row, 0) == lo && u64at(row, 8) == hi {
            return Err(ProgramError::Custom(13001));
        }
    }
    Ok(())
}
use pinocchio::error::ProgramError;
fn mark(id: &Address, p: &A, a: &A, n: &Hash) -> ProgramResult {
    let k = bucket(n);
    if a.is_data_empty() {
        create(id, p, a, &[b"nf", &k], 24, PAGE)?;
        put(&mut (*a).clone().try_borrow_mut()?, 2, &k);
    } else {
        let len = a.data_len() + 16;
        fund(p, a, len)?;
        grow(a, len)?;
    }
    let end = a.data_len();
    put(&mut (*a).clone().try_borrow_mut()?, end - 16, &n[..16]);
    Ok(())
}

fn root(id: &Address, a: &A, ix: u32, r: &Hash) -> ProgramResult {
    if a.data_len() == 72 {
        pda(id, a, &[b"root", r])?;
        owned(id, a, PIN, 72)?;
        let b = a.try_borrow()?;
        need(u32at(&b, 4) == ix && h(&b, 8) == *r)
    } else {
        need(tree_id(id, a)? == ix && tree::known(&a.try_borrow()?, r))
    }
}
struct Order<'a> {
    o: &'a [u8],
    m: [&'a [u8]; 3],
    asset: u32,
    value: u64,
    relay: u64,
    day: u32,
    bps: u16,
}
impl<'a> Order<'a> {
    #[inline(never)]
    fn parse(id: &Address, a: &[A], op: u8, d: &'a [u8], b: &[u8]) -> R<Self> {
        let (len, deadline, executor) = match op {
            5 => (155, 25, 83),
            6 => (93, 45, 53),
            _ => (163, 83, 91),
        };
        need(d.len() >= len && d[0] == op - 4)?;
        let (o, mut extra) = d.split_at(len);
        let mut m: [&[u8]; 3] = [&[]; 3];
        for v in m.iter_mut().take(if op == 6 { 2 } else { 3 }) {
            need(extra.len() >= 2)?;
            let n = u16at(extra, 0) as usize;
            need(n <= 256 && extra.len() >= 2 + n)?;
            *v = &extra[2..2 + n];
            extra = &extra[2 + n..]
        }
        need(extra.is_empty())?;
        let exec = h(o, executor);
        need((u64at(o, deadline) as i64) >= now()? && (exec == ZERO || a[0].address().as_ref() == exec))?;
        let (asset, value) = if op == 7 { (1, u64at(o, 1)) } else { (u32at(o, 1), u64at(o, 5)) };
        let relay = u64at(o, executor + 32);
        let bps = u16at(&a[1].try_borrow()?, 72);
        let unlock = u32::try_from(u64at(b, 24)).map_err(|_| BAD)?;
        need(value > 0 && asset > 0 && unlock <= day()?)?;
        need(
            u64at(b, 0) == asset as u64
                && u64at(b, 8) == 0
                && u64at(b, 16) == 0
                && u64at(b, 32) == value & 0xffff_ffff
                && u64at(b, 40) == value >> 32
                && u64at(b, 48) == 0
                && u64at(b, 56) == bps as u64,
        )?;
        let ext = hash(&[b"selora:1", id.as_ref(), o, &hash(&[m[0]]), &hash(&[m[1]]), &hash(&[m[2]])]);
        for i in 0..8 {
            need(u64at(b, 64 + 8 * i) == u32at(&ext, 4 * i) as u64)?
        }
        for i in 0..6 {
            need(tree::canonical(&h(b, 128 + 32 * i)))?
        }
        if op != 6 {
            need(o[len - 32..] == b[288..320])?
        }
        need(h(b, 224) != ZERO && h(b, 256) != ZERO)?;
        Ok(Self { o, m, asset, value, relay, day: unlock, bps })
    }
    fn exit_check(&self, q: &Queue, a: &[A], p: &A) -> ProgramResult {
        let (to, rest) = a.split_first().ok_or(BAD)?;
        dest(q.v, to)?;
        key(to, &self.o[13..45])?;
        need(self.relay < self.value && !to.owned_by(q.id))?;
        if self.asset == 1 {
            need(rest.is_empty() && available(q.v)? >= self.value)
        } else {
            let [rev, m, t, src, dst, extra @ ..] = rest else { return Err(BAD) };
            asset(q.id, rev, self.asset, m, t)?;
            need(token::balance(src, q.v.address(), m, t)? >= self.value)?;
            token::balance(dst, to.address(), m, t)?;
            if self.relay != 0 {
                let [fee] = extra else { return Err(BAD) };
                token::balance(fee, p.address(), m, t)?;
            } else {
                need(extra.is_empty())?
            }
            Ok(())
        }
    }
    fn exit(&self, q: &Queue, a: &[A], p: &A) -> ProgramResult {
        let net = sub(self.value, self.relay)?;
        if self.asset == 1 {
            pay(q.v, &a[0], net, q.bump)?;
            pay(q.v, p, self.relay, q.bump)?;
        } else {
            let bump = [q.bump];
            let seeds = [Seed::from(b"vault"), Seed::from(&bump)];
            let dec = a[1].try_borrow()?[1];
            let transfer =
                |to: &A, n| token::transfer(&a[4], to, q.v, &a[2], &a[3], n, dec, &[Signer::from(&seeds)]);
            transfer(&a[5], net)?;
            if self.relay > 0 {
                transfer(&a[6], self.relay)?
            }
        }
        q.ev.payout(self.asset, &a[0], net)?;
        q.ev.payout(self.asset, p, self.relay)
    }
}

#[inline(never)]
pub fn finish(id: &Address, a: &[A], op: u8, d: &[u8]) -> ProgramResult {
    need(d.len() >= 32)?;
    let (q, rest) = Queue::check(id, a, if op == 5 { 3 } else { 2 })?;
    let [s, x, y, source, tail @ ..] = rest else { return Err(BAD) };
    let p = &a[0];
    let digest = h(d, 0);
    session(id, s, p, &digest)?;
    let session = s.try_borrow()?;
    let b = check::finish(&session[HDR..], &digest)?;
    let o = Order::parse(id, a, op, &d[32..], b)?;
    if op == 6 {
        let to = tail.first().ok_or(BAD)?.address();
        need(to != x.address() && to != y.address() && to != a[5].address())?;
    }
    root(id, source, u32::try_from(u64at(b, 320)).map_err(|_| BAD)?, &h(b, 128))?;
    let (n, m) = (h(b, 160), h(b, 192));
    need(n[..16] != m[..16])?;
    unused(id, x, &n)?;
    unused(id, y, &m)?;
    match op {
        5 => trade::validate(&q, tail, a, &o)?,
        6 => o.exit_check(&q, tail, p)?,
        _ => meter::validate(id, tail, o.o, q.v)?,
    }
    mark(id, p, x, &n)?;
    mark(id, p, y, &m)?;
    q.ev.emit(2, &[&n, &m])?;
    for j in 0..2 {
        q.note(&h(b, 224 + j * 32), o.asset, o.day, 0, o.m[j])?
    }
    drop(session);
    match op {
        5 => trade::execute(&q, tail, p, &o)?,
        6 => o.exit(&q, tail, p)?,
        _ => meter::open(&q, p, &tail[0], o.o, o.m[2])?,
    }
    close(s, p)
}
