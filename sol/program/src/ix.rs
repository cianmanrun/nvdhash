use crate::{check, event, state::*, token, tree, Address, ProgramResult, A};
use pinocchio_system::instructions::Transfer;

pub fn init(id: &Address, a: &[A], d: &[u8]) -> ProgramResult {
    let [p, c, t, v, sys, pd] = a else { return Err(BAD) };
    need(d.len() == 90 && u16at(d, 64) < 10000 && h(d, 32) != ZERO)?;
    payer(p)?;
    system(sys)?;
    empty(c)?;
    empty(t)?;
    empty(v)?;
    let loader = Address::from_str_const("BPFLoaderUpgradeab1e11111111111111111111111");
    pda(&loader, pd, &[id.as_ref()])?;
    need(pd.owned_by(&loader) && pd.data_len() >= 45)?;
    let data = pd.try_borrow()?;
    need(u32at(&data, 0) == 3 && data[12] == 1)?;
    key(p, &data[13..45])?;
    pda(id, c, &[b"config"])?;
    pda(id, t, &[b"tree", &[0; 4]])?;
    pda(id, v, &[b"vault"])?;
    need(v.address().as_ref() != &d[32..64] && id.as_ref() != &d[32..64] && id.as_ref() != &d[..32])?;
    create(id, p, c, &[b"config"], CFG, CONFIG)?;
    new_tree(id, p, t, 0)?;
    fund(p, v, 0)?;
    let mut x = *c;
    let mut b = x.try_borrow_mut()?;
    put(&mut b, 8, &d[..66]);
    put(&mut b, 76, &2u32.to_le_bytes());
    put(&mut b, 88, &d[66..]);
    Ok(())
}

pub fn register(id: &Address, a: &[A], d: &[u8]) -> ProgramResult {
    let [p, c, m, t, by_mint, rev, v, ata, sys, assoc, e, me] = a else { return Err(BAD) };
    need(d.is_empty())?;
    payer(p)?;
    cfg(id, c)?;
    write(c)?;
    vault(id, v)?;
    let ev = event::Events::new(id, e, me)?;
    let decimals = token::mint(m, t)?;
    let num = u32at(&c.try_borrow()?, 76);
    let next = num.checked_add(1).ok_or(BAD)?;
    let k = num.to_le_bytes();
    let sm: &[&[u8]] = &[b"asset", m.address().as_ref()];
    let sr: &[&[u8]] = &[b"asset-id", &k];
    empty(by_mint)?;
    empty(rev)?;
    pda(id, by_mint, sm)?;
    pda(id, rev, sr)?;
    token::prepare(p, ata, v, m, sys, t, assoc)?;
    token::create(p, ata, v, m, sys, t, assoc)?;
    for (mut x, s) in [(*by_mint, sm), (*rev, sr)] {
        create(id, p, &x, s, 72, ASSET)?;
        let mut b = x.try_borrow_mut()?;
        b[1] = decimals;
        put(&mut b, 4, &k);
        put(&mut b, 8, m.address().as_ref());
        put(&mut b, 40, t.address().as_ref());
    }
    put(&mut (*c).clone().try_borrow_mut()?, 76, &next.to_le_bytes());
    ev.emit(7, &[&k, m.address().as_ref()])
}
pub fn admin(id: &Address, a: &[A], d: &[u8]) -> ProgramResult {
    let [g, c] = a else { return Err(BAD) };
    cfg(id, c)?;
    write(c)?;
    sign(g)?;
    let mut x = *c;
    let mut b = x.try_borrow_mut()?;
    need(h(&b, 8) != ZERO)?;
    key(g, &b[8..40])?;
    match d {
        [0, ..] if d.len() == 25 => put(&mut b, 88, &d[1..]),
        [1, p] if *p < 2 => b[74] = *p,
        [2, ..] if d.len() == 5 => {
            let n = u32at(d, 1);
            need(n >= 2 && n < u32at(&b, 76) && u32at(&b, 80) == 0)?;
            put(&mut b, 80, &d[1..])
        }
        [3, ..] if d.len() == 33 && h(d, 1) != ZERO && &d[1..] != id.as_ref() => put(&mut b, 8, &d[1..]),
        [4] => put(&mut b, 8, &ZERO),
        _ => return Err(BAD),
    }
    Ok(())
}
#[inline(never)]
pub fn deposit(id: &Address, a: &[A], d: &[u8]) -> ProgramResult {
    need((45..=301).contains(&d.len()))?;
    let (q, tail) = Queue::check(id, a, 1)?;
    let p = &a[0];
    let config = a[1].try_borrow()?;
    let n = u32at(d, 0);
    let value = u64at(d, 4);
    need(config[74] == 0 && value > 0 && d[44] <= 1)?;
    let unlock = if d[44] == 1 {
        need(n >= 2 && n == u32at(&config, 80))?;
        day()?.checked_add(36).ok_or(BAD)? / 7 * 7
    } else {
        0
    };
    let leaf = tree::coin(&h(d, 12), n, unlock, value)?;
    if n == 1 {
        let [dep] = tail else { return Err(BAD) };
        let seeds: &[&[u8]] = &[b"dep", p.address().as_ref()];
        pda(id, dep, seeds)?;
        write(dep)?;
        let old = if dep.is_data_empty() {
            empty(dep)?;
            0
        } else {
            owned(id, dep, DEP, 16)?;
            u64at(&dep.try_borrow()?, 8)
        };
        let total = add(old, value)?;
        let end = add(available(q.v)?, value)?;
        need(value >= u64at(&config, 88) && total <= u64at(&config, 96) && end <= u64at(&config, 104))?;
        drop(config);
        if dep.is_data_empty() {
            create(id, p, dep, seeds, 16, DEP)?
        }
        Transfer { from: p, to: q.v, lamports: value }.invoke()?;
        need(available(q.v)? == end)?;
        put(&mut (*dep).clone().try_borrow_mut()?, 8, &total.to_le_bytes());
    } else {
        let [rev, m, t, src, dst] = tail else { return Err(BAD) };
        let decimals = asset(id, rev, n, m, t)?;
        token::balance(src, p.address(), m, t)?;
        token::balance(dst, q.v.address(), m, t)?;
        drop(config);
        token::transfer(src, dst, p, m, t, value, decimals, &[])?;
    }
    q.note(&leaf, n, unlock, value, &d[45..])
}

pub fn append(id: &Address, a: &[A], d: &[u8]) -> ProgramResult {
    let [t, e, me] = a else { return Err(BAD) };
    need(d.len() == 5 && d[4] > 0)?;
    let ix = tree_id(id, t)?;
    write(t)?;
    let ev = event::Events::new(id, e, me)?;
    need(ix == u32at(d, 0))?;
    if t.data_len() == SHORT {
        grow(t, tree::SIZE)?
    }
    let mut x = *t;
    let mut b = x.try_borrow_mut()?;
    let root = tree::append(&mut b, d[4])?;
    let n = tree::inserted(&b) as u64;
    drop(b);
    ev.emit(4, &[&ix.to_le_bytes(), &n.to_le_bytes(), &root])
}
pub fn pin(id: &Address, a: &[A], op: u8, d: &[u8]) -> ProgramResult {
    let [p, x, rest @ ..] = a else { return Err(BAD) };
    need(d.len() == 36)?;
    payer(p)?;
    write(x)?;
    let seeds: &[&[u8]] = &[b"root", &d[4..]];
    pda(id, x, seeds)?;
    if op == 11 {
        let [t, sys] = rest else { return Err(BAD) };
        system(sys)?;
        need(tree_id(id, t)? == u32at(d, 0) && tree::known(&t.try_borrow()?, &h(d, 4)))?;
        create(id, p, x, seeds, 72, PIN)?;
        let mut u = *x;
        let mut b = u.try_borrow_mut()?;
        put(&mut b, 4, d);
        put(&mut b, 40, p.address().as_ref());
        Ok(())
    } else {
        need(rest.is_empty())?;
        owned(id, x, PIN, 72)?;
        need(&x.try_borrow()?[4..40] == d)?;
        key(p, &x.try_borrow()?[40..72])?;
        close(x, p)
    }
}
#[inline(never)]
pub fn session(id: &Address, a: &[A], op: u8, d: &[u8]) -> ProgramResult {
    let [p, s, rest @ ..] = a else { return Err(BAD) };
    write(p)?;
    write(s)?;
    if op == 14 {
        need(d.len() == 32 && rest.is_empty())?;
        state_session(id, s, p, &h(d, 0))?;
        let created = u64at(&s.try_borrow()?, 72);
        need(p.is_signer() || now()? as u64 > add(created, 3600)?)?;
        return close(s, p);
    }
    sign(p)?;
    if op == 4 {
        need(rest.is_empty())?;
        owned(id, s, SESSION, HDR + check::SIZE)?;
        let digest = h(&s.try_borrow()?, 40);
        state_session(id, s, p, &digest)?;
        return check::query(&mut (*s).clone().try_borrow_mut()?[HDR..], d);
    }
    need(d.len() >= 33)?;
    let digest = h(d, 0);
    if d[32] == 0 {
        let [sys] = rest else { return Err(BAD) };
        system(sys)?;
        payer(p)?;
        create(id, p, s, &[b"session", p.address().as_ref(), &digest], HDR + check::SIZE, SESSION)?;
        let mut x = *s;
        let mut b = x.try_borrow_mut()?;
        put(&mut b, 8, p.address().as_ref());
        put(&mut b, 40, &digest);
        put(&mut b, 72, &now()?.to_le_bytes());
    } else {
        need(rest.is_empty())?;
        state_session(id, s, p, &digest)?;
    }
    check::begin(&mut (*s).clone().try_borrow_mut()?[HDR..], &digest, &d[32..])
}
use crate::state::session as state_session;

#[cfg(feature = "test-pool")]
pub fn measure(op: u8, d: &[u8]) -> ProgramResult {
    use pinocchio::cpi::set_return_data;
    match op {
        240 if d.len() == 64 => set_return_data(&tree::node(&h(d, 0), &h(d, 32))),
        241 if d.len() == 48 => set_return_data(&tree::coin(&h(d, 0), u32at(d, 32), u32at(d, 36), u64at(d, 40))?),
        242 if d.len() == 64 => set_return_data(&h(d, 0)),
        _ => return Err(BAD),
    }
    Ok(())
}
