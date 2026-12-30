use super::*;

fn fee(n: u64, bps: u16) -> u64 {
    ((n as u128 * bps as u128) / 10000) as u64
}
fn input(o: &Order) -> R<u64> {
    if o.asset != 1 {
        return Ok(o.value);
    }
    let n = sub(o.value, add(fee(o.value, o.bps), o.relay)?)?;
    need(n != 0)?;
    Ok(n)
}
pub(super) fn validate(q: &Queue, tail: &[A], a: &[A], o: &Order) -> ProgramResult {
    let [treasury, rev, r @ ..] = tail else { return Err(BAD) };
    let d = o.o;
    let buy = o.asset == 1;
    let out = u32at(d, 13);
    need((buy && out >= 2 || !buy && out == 1) && r.len() >= 6 && (1..=3).contains(&d[33]) && u64at(d, 17) > 0)?;
    dest(q.v, treasury)?;
    key(treasury, &a[1].try_borrow()?[40..72])?;
    key(&r[0], &d[34..66])?;
    write(&r[0])?;
    need(r[2].address() == q.v.address() && r[4].address() == a[0].address())?;
    need(r[0].address() != q.v.address() && r[0].address() != r[3].address() && r[0].address() != r[4].address())?;
    asset(q.id, rev, if buy { out } else { o.asset }, &r[1], &r[5])?;
    let bal = token::balance(&r[3], q.v.address(), &r[1], &r[5])?;
    need(if buy { available(q.v)? >= o.value } else { bal >= o.value })?;
    input(o)?;
    #[cfg(not(feature = "test-pool"))]
    let price = {
        let writable: &[u8] = match d[33] {
            1 => &[0, 2, 3, 10, 13, 14, 15, 16, 17, 18, 19, 20, 23, 24],
            2 => &[0, 2, 3, 10, 13, 14, 15, 17],
            _ => &[0, 3, 10, 14, 15, 16],
        };
        crate::preflight::validate(d[33], r, writable)?;
        if d[33] != 1 {
            need(r[10].lamports() == 0 && r[10].is_data_empty())?
        }
        if d[66] == 0 {
            return Ok(());
        }
        selora_swap::price(d[33], r)?
    };
    #[cfg(feature = "test-pool")]
    let price = fixture_price(r)?;
    let limit = u128::from_le_bytes(get(d, 67));
    need(match d[66] {
        0 => true,
        1 => price > 0 && price <= limit,
        2 => limit > 0 && price >= limit,
        _ => false,
    })
}
#[inline(never)]
pub(super) fn execute(q: &Queue, tail: &[A], p: &A, o: &Order) -> ProgramResult {
    let r = &tail[2..];
    let buy = o.asset == 1;
    let swap = input(o)?;
    let bump = [q.bump];
    let seeds = [Seed::from(b"vault"), Seed::from(&bump)];
    let signer = [Signer::from(&seeds)];
    let tokens = || token::balance(&r[3], q.v.address(), &r[1], &r[5]);
    let (sol, base) = (available(q.v)?, tokens()?);
    #[cfg(not(feature = "test-pool"))]
    selora_swap::swap(o.o[33], buy, swap, r, &signer)?;
    #[cfg(feature = "test-pool")]
    fixture_swap(o.o[33], buy, swap, r, &signer)?;
    let (after, amount) = (available(q.v)?, tokens()?);
    let gross = if buy {
        need(sub(sol, after)? == swap)?;
        sub(amount, base)?
    } else {
        need(sub(base, amount)? == swap)?;
        sub(after, sol)?
    };
    let charge = fee(if buy { o.value } else { gross }, o.bps);
    let net = if buy { gross } else { sub(gross, add(charge, o.relay)?)? };
    need(net != 0 && net >= u64at(o.o, 17))?;
    let out = u32at(o.o, 13);
    let leaf = tree::coin(&h(o.o, 123), out, 0, net)?;
    q.note(&leaf, out, 0, net, o.m[2])?;
    pay(q.v, &tail[0], charge, q.bump)?;
    pay(q.v, p, o.relay, q.bump)?;
    q.ev.payout(1, &tail[0], charge)?;
    q.ev.payout(1, p, o.relay)?;
    q.ev.emit(
        3,
        &[
            &o.asset.to_le_bytes(),
            &out.to_le_bytes(),
            &o.value.to_le_bytes(),
            &swap.to_le_bytes(),
            &gross.to_le_bytes(),
            &charge.to_le_bytes(),
            &o.relay.to_le_bytes(),
            &net.to_le_bytes(),
        ],
    )
}

#[cfg(feature = "test-pool")]
fn fixture_price(r: &[A]) -> R<u128> {
    need(r.len() == 9 && r[8].executable())?;
    key(&r[8], &[77; 32])?;
    system(&r[7])?;
    pda(r[8].address(), &r[0], &[b"pool", r[1].address().as_ref()])?;
    empty(&r[0])?;
    token::balance(&r[6], r[0].address(), &r[1], &r[5])?;
    Ok(500_000_000_000)
}
#[cfg(feature = "test-pool")]
fn fixture_swap(venue: u8, buy: bool, amount: u64, r: &[A], signer: &[Signer]) -> ProgramResult {
    use pinocchio::{
        cpi::invoke_signed,
        instruction::{InstructionAccount as M, InstructionView},
    };
    let mut d = [0; 10];
    d[0] = buy as u8;
    put(&mut d, 1, &amount.to_le_bytes());
    d[9] = venue - 1;
    let accounts = [
        M::writable(r[0].address()),
        M::readonly(r[1].address()),
        M::writable_signer(r[2].address()),
        M::writable(r[3].address()),
        M::writable(r[6].address()),
        M::readonly(r[5].address()),
        M::readonly(r[7].address()),
    ];
    let ix = InstructionView { program_id: r[8].address(), accounts: &accounts, data: &d };
    invoke_signed(&ix, &[&r[0], &r[1], &r[2], &r[3], &r[6], &r[5], &r[7]], signer)
}
