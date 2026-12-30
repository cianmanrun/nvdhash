use crate::{AccountView as A, ProgramError as E, CASHBACK, COMPLETE, RESERVES};
use pinocchio::{Address, ProgramResult};

const PUMP: Address = Address::from_str_const("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const AMM: Address = Address::from_str_const("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
const RAY: Address = Address::from_str_const("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C");
const FEE: Address = Address::from_str_const("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");
const ATA: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN22: Address = Address::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const SOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");
const SYS: Address = Address::new_from_array([0; 32]);

fn check(ok: bool) -> ProgramResult {
    if ok {
        Ok(())
    } else {
        Err(E::InvalidAccountData)
    }
}

fn key(d: &[u8], i: usize, k: &Address) -> bool {
    d.get(i..i + 32) == Some(k.as_ref())
}

fn num(d: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(d[i..i + 8].try_into().unwrap())
}

fn pda(x: &A, program: &Address, seeds: &[&[u8]]) -> ProgramResult {
    match Address::try_find_program_address(seeds, program) {
        Some((k, _)) if x.address() == &k => Ok(()),
        _ => Err(E::InvalidSeeds),
    }
}

fn wsol(x: &A, authority: &[u8]) -> ProgramResult {
    pda(x, &ATA, &[authority, TOKEN.as_ref(), SOL.as_ref()])
}

pub fn tokens(x: &A, mint: &A, authority: &A) -> Result<u64, E> {
    let d = x.try_borrow()?;
    check(
        x.has_same_owner(mint)
            && (d.len() == 165 || (mint.owned_by(&TOKEN22) && d.get(165) == Some(&2) && d.len() != 355))
            && d[108] == 1
            && key(&d, 0, mint.address())
            && key(&d, 32, authority.address()),
    )?;
    Ok(num(&d, 64))
}

fn ray_side(d: &[u8], i: usize, mint: &A, vault: &A, authority: &A) -> Result<u64, E> {
    check(
        key(d, 168 + 32 * i, mint.address())
            && key(d, 72 + 32 * i, vault.address())
            && key(d, 232 + 32 * i, &mint.owner()),
    )?;
    // 未领取的三种费用仍在金库中，不参与定价。
    let mut n = tokens(vault, mint, authority)?;
    for offset in [341, 357, 397] {
        n = n.checked_sub(num(d, offset + 8 * i)).ok_or(RESERVES)?;
    }
    Ok(n)
}

#[inline(never)]
pub fn price(venue: u8, a: &[A]) -> Result<u128, E> {
    let (count, id, tag) = match venue {
        1 => (28, PUMP, [23, 183, 248, 55, 96, 216, 172, 96]),
        2 => (19, AMM, [241, 154, 109, 4, 17, 177, 109, 188]),
        3 => (17, RAY, [247, 237, 227, 245, 215, 195, 222, 70]),
        _ => return Err(E::InvalidInstructionData),
    };
    if a.len() != count {
        return Err(E::NotEnoughAccountKeys);
    }
    let (pool, mint) = (&a[0], &a[1]);
    let d = pool.try_borrow()?;
    check(a[11].address() == &id && a[11].executable() && pool.owned_by(&id) && d.starts_with(&tag))?;
    check(
        mint.address() != &SOL
            && a[6].address() == &SOL
            && a[6].owned_by(&TOKEN)
            && (a[5].address() == &TOKEN || a[5].address() == &TOKEN22)
            && mint.owned_by(a[5].address()),
    )?;
    let m = mint.try_borrow()?;
    check((m.len() == 82 || (mint.owned_by(&TOKEN22) && m.get(165) == Some(&1) && m.len() != 355)) && m[45] == 1)?;
    let (base, sol) = match venue {
        1 => {
            pda(pool, &PUMP, &[b"bonding-curve", mint.address().as_ref()])?;
            check(d.len() >= 49)?;
            if d[48] != 0 {
                return Err(COMPLETE);
            }
            // 老内盘没有 quote_mint 字段，原生 SOL 的值为全零。
            check(d.len() >= 81 && (d.len() <= 83 || d[83..d.len().min(115)].iter().all(|b| *b == 0)))?;
            (num(&d, 8), num(&d, 16))
        }
        2 => {
            check(
                d.len() >= 243
                    && key(&d, 43, mint.address())
                    && key(&d, 75, &SOL)
                    && key(&d, 139, a[13].address())
                    && key(&d, 171, a[14].address()),
            )?;
            if d.get(244).copied().unwrap_or(0) != 0 {
                return Err(CASHBACK);
            }
            let b = tokens(&a[13], mint, pool)?;
            let q = tokens(&a[14], &a[6], pool)?;
            let v = if d.len() >= 261 { i128::from_le_bytes(d[245..261].try_into().unwrap()) } else { 0 };
            let sol = v.checked_add(q as i128).and_then(|n| u64::try_from(n).ok()).ok_or(RESERVES)?;
            (b, sol)
        }
        _ => {
            check(
                d.len() >= 413
                    && d[329] & 4 == 0
                    && key(&d, 8, a[13].address())
                    && key(&d, 296, a[16].address())
                    && a[12].address() == &Address::from_str_const("GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL")
                    && a[13].owned_by(&RAY)
                    && a[16].owned_by(&RAY),
            )?;
            let i = usize::from(key(&d, 168, &SOL));
            (ray_side(&d, i, mint, &a[14], &a[12])?, ray_side(&d, 1 - i, &a[6], &a[15], &a[12])?)
        }
    };
    if base == 0 || sol == 0 {
        return Err(RESERVES);
    }
    Ok((sol as u128) * 1_000_000_000_000 / base as u128)
}

#[inline(never)]
pub fn validate(venue: u8, a: &[A], writable: &[u8]) -> ProgramResult {
    price(venue, a)?;
    let k = |i: usize| a[i].address().as_ref();
    let (vault, payer) = (&a[2], &a[4]);
    if !payer.is_signer() {
        return Err(E::MissingRequiredSignature);
    }
    check(
        payer.address() != vault.address()
            && !vault.is_signer()
            && vault.owned_by(&SYS)
            && vault.is_data_empty()
            && payer.owned_by(&SYS)
            && payer.is_data_empty()
            && a[7].address() == &TOKEN
            && a[8].address() == &SYS
            && a[9].address() == &ATA,
    )?;
    for i in [2, 4, 10] {
        check(a[i].is_writable())?;
    }
    for &i in writable {
        check(a[i as usize].is_writable())?;
    }
    for i in [5, 7, 8, 9] {
        check(a[i].executable())?;
    }
    pda(&a[3], &ATA, &[k(2), k(5), k(1)])?;
    wsol(&a[10], k(2))?;
    if venue == 3 {
        return Ok(());
    }
    let g = a[12].try_borrow()?;
    if venue == 2 {
        check(
            a[12].address() == &Address::from_str_const("ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw")
                && a[12].owned_by(&AMM)
                && g.len() >= 675
                && a[16].owned_by(&FEE)
                && a[16].address() == &Address::from_str_const("5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx")
                && a[18].address() == &Address::from_str_const("GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR"),
        )?;
        pda(&a[15], &AMM, &[b"user_volume_accumulator", k(2)])?;
        return wsol(&a[17], &g[643..675]);
    }
    let d = a[0].try_borrow()?;
    check(
        a[12].address() == &Address::from_str_const("4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf")
            && a[12].owned_by(&PUMP)
            && key(&g, if d.get(81) == Some(&1) { 483 } else { 41 }, a[13].address())
            && key(&g, 741, a[15].address())
            && a[26].address() == &FEE
            && a[26].executable()
            && a[22].address() == &Address::from_str_const("Hq2wp8uJ9jCPsYgNHex8RtqdvMPfVGoYwjvF1ATiwn2Y")
            && a[25].address() == &Address::from_str_const("8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt")
            && a[25].owned_by(&FEE)
            && a[27].address() == &Address::from_str_const("Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1"),
    )?;
    pda(&a[17], &ATA, &[k(0), k(5), k(1)])?;
    tokens(&a[17], &a[1], &a[0])?;
    pda(&a[19], &PUMP, &[b"creator-vault", &d[49..81]])?;
    pda(&a[21], &FEE, &[b"sharing-config", k(1)])?;
    pda(&a[23], &PUMP, &[b"user_volume_accumulator", k(2)])?;
    for (ata, owner) in [(14, 13), (16, 15), (18, 0), (20, 19), (24, 23)] {
        wsol(&a[ata], k(owner))?;
    }
    Ok(())
}
