use crate::{hash, state::*, tree, Address, Hash, ProgramResult, A};

const BASE: usize = 120;
pub fn validate(id: &Address, a: &[A], o: &[u8], v: &A) -> ProgramResult {
    let [x] = a else { return Err(BAD) };
    let k = u16at(o, 41);
    let unit = u64at(o, 43);
    need((1..=4096).contains(&k) && unit > 0 && h(o, 9) != ZERO && h(o, 51) != ZERO)?;
    need(&o[51..83] != v.address().as_ref() && (u64at(o, 83) as i64) > now()?)?;
    need(add(unit.checked_mul(k as u64).ok_or(BAD)?, u64at(o, 123))? == u64at(o, 1))?;
    empty(x)?;
    pda(id, x, &[b"meter", &o[9..41]])?;
    Ok(())
}
pub fn open(q: &Queue, p: &A, x: &A, o: &[u8], memo: &[u8]) -> ProgramResult {
    create(q.id, p, x, &[b"meter", &o[9..41]], BASE + memo.len(), METER)?;
    let mut u = *x;
    let mut b = u.try_borrow_mut()?;
    put(&mut b, 4, &o[9..91]);
    put(&mut b, 86, &o[131..163]);
    put(&mut b, BASE, memo);
    drop(b);
    let relay = u64at(o, 123);
    pay(q.v, p, relay, q.bump)?;
    q.ev.payout(1, p, relay)?;
    q.ev.emit(5, &[&o[9..91]])
}
#[inline(never)]
fn chain(mut x: Hash, k: u16) -> Hash {
    for _ in 0..k {
        x = hash(&[&x])
    }
    x
}
#[inline(never)]
pub fn settle(id: &Address, a: &[A], op: u8, d: &[u8]) -> ProgramResult {
    let x = a.get(7).ok_or(BAD)?;
    need((BASE..=BASE + 256).contains(&x.data_len()))?;
    owned(id, x, METER, x.data_len())?;
    write(x)?;
    let b = x.try_borrow()?;
    let root = h(&b, 4);
    pda(id, x, &[b"meter", &root])?;
    let units = u16at(&b, 36);
    let unit = u64at(&b, 38);
    let expiry = u64at(&b, 78) as i64;
    let k = if op == 8 {
        need(d.len() == 34 && now()? <= expiry)?;
        key(&a[0], &b[46..78])?;
        sign(&a[0])?;
        u16at(d, 0)
    } else {
        need(d == root && now()? > expiry)?;
        0
    };
    need(k <= units && units <= 4096)?;
    let (q, tail) = Queue::check(id, a, u32::from(k < units))?;
    need(tail.len() == 1)?;
    if op == 8 {
        need(chain(h(d, 2), k) == root)?
    }
    let paid = unit.checked_mul(k as u64).ok_or(BAD)?;
    let refund = unit.checked_mul((units - k) as u64).ok_or(BAD)?;
    if refund > 0 {
        let leaf = tree::coin(&h(&b, 86), 1, 0, refund)?;
        q.note(&leaf, 1, 0, refund, &b[BASE..])?;
    }
    drop(b);
    // 保留 PDA 占位，防止同一 root 再开。租金不发给关户人。
    let mut account = *x;
    account.try_borrow_mut()?.fill(0);
    account.try_borrow_mut()?[0] = 0xff;
    pinocchio::Resize::resize(&mut account, 1)?;
    pay(q.v, &a[0], paid, q.bump)?;
    q.ev.payout(1, &a[0], paid)?;
    q.ev.emit(6, &[&root, &k.to_le_bytes(), &paid.to_le_bytes(), &refund.to_le_bytes()])
}
