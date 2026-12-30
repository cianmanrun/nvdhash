use pinocchio::{error::ProgramError, ProgramResult};
use ProgramError::{InvalidAccountData, InvalidInstructionData};

include!("tree_constants.rs");

const P: u64 = 0xffff_ffff_0000_0001;
const M: u64 = 0xffff_ffff;
const DEPTH: usize = 20;
const FRONT: usize = 24;
const QUEUE: usize = FRONT + DEPTH * 32;
const ROOTS: usize = QUEUE + 64 * 32;
pub const SIZE: usize = ROOTS + 256 * 32;

type Hash = [u8; 32];
type Half = [u64; 4];

#[inline(always)]
fn add(x: u64, y: u64) -> u64 {
    let z = x.wrapping_add(y);
    if x >= P.wrapping_sub(y) {
        z.wrapping_add(M)
    } else {
        z
    }
}

#[inline(always)]
fn sub(x: u64, y: u64) -> u64 {
    let z = x.wrapping_sub(y);
    if x < y {
        z.wrapping_sub(M)
    } else {
        z
    }
}

#[inline(always)]
fn half(x: u64) -> u64 {
    (x >> 1) + if x & 1 == 0 { 0 } else { (P >> 1) + 1 }
}

// sBPF 上只用 u64 乘法。2^64 ≡ M，2^96 ≡ -1。
#[inline(always)]
fn mul(x: u64, y: u64) -> u64 {
    let (a, b, c, d) = (x & M, x >> 32, y & M, y >> 32);
    let t = a * d + ((a * c) >> 32);
    let hi = b * d + (t >> 32) + (((t & M) + b * c) >> 32);
    add(sub(x.wrapping_mul(y), hi >> 32), (hi & M) * M)
}

#[inline(never)]
fn sbox(x: u64, k: u64) -> u64 {
    let a = add(x, k);
    let b = mul(mul(a, a), a);
    mul(mul(b, b), a)
}

#[inline(always)]
fn m4(a: u64, b: u64, c: u64, d: u64) -> Half {
    let (u, v) = (add(a, b), add(c, d));
    let s = add(u, v);
    let (x, y) = (add(s, b), add(s, d));
    [add(x, u), add(x, add(c, c)), add(y, v), add(y, add(a, a))]
}

#[inline(never)]
fn mix(t: &mut [u64; 8]) {
    let a = m4(t[0], t[1], t[2], t[3]);
    let b = m4(t[4], t[5], t[6], t[7]);
    for i in 0..4 {
        let s = add(a[i], b[i]);
        t[i] = add(s, a[i]);
        t[i + 4] = add(s, b[i]);
    }
}

#[inline(never)]
fn full(t: &mut [u64; 8], rounds: &[[u64; 8]]) {
    for k in rounds {
        for i in 0..8 {
            t[i] = sbox(t[i], k[i]);
        }
        mix(t);
    }
}

#[inline(never)]
fn perm(l: Half, r: Half) -> [u64; 8] {
    let mut t = [l[0], l[1], l[2], l[3], r[0], r[1], r[2], r[3]];
    mix(&mut t);
    full(&mut t, &FULL[..4]);
    let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = t;
    for &k in &PARTIAL {
        a = sbox(a, k);
        let s = add(add(add(a, b), add(c, d)), add(add(e, f), add(g, h)));
        a = sub(s, add(a, a));
        b = add(s, b);
        c = add(s, add(c, c));
        d = add(s, half(d));
        e = add(s, add(e, add(e, e)));
        f = sub(s, half(f));
        g = sub(s, add(g, add(g, g)));
        let hh = add(h, h);
        h = sub(s, add(hh, hh));
    }
    t = [a, b, c, d, e, f, g, h];
    full(&mut t, &FULL[4..]);
    t
}

fn unpack(x: &Hash) -> Half {
    core::array::from_fn(|i| u64::from_le_bytes(x[i * 8..i * 8 + 8].try_into().unwrap()))
}

fn pack(x: Half) -> Hash {
    let mut out = [0; 32];
    for i in 0..4 {
        out[i * 8..i * 8 + 8].copy_from_slice(&x[i].to_le_bytes());
    }
    out
}

pub fn canonical(x: &Hash) -> bool {
    unpack(x).iter().all(|&v| v < P)
}

pub fn node(l: &Hash, r: &Hash) -> Hash {
    let t = perm(unpack(l), unpack(r));
    pack([t[4], t[5], t[6], t[7]])
}

pub fn coin(part: &Hash, asset: u32, day: u32, amount: u64) -> Result<Hash, ProgramError> {
    if asset == 0 || !canonical(part) {
        return Err(InvalidInstructionData);
    }
    let c = perm(unpack(part), [0, 0, 0, 3]);
    let x = perm([asset as u64, 0, 0, day as u64], [amount & M, amount >> 32, 0, 4]);
    let y = perm([x[0], x[1], x[2], x[3]], [c[4], c[5], c[6], c[7]]);
    Ok(pack([y[0], y[1], y[2], y[3]]))
}

fn word(d: &[u8], p: usize) -> u32 {
    u32::from_le_bytes(d[p..p + 4].try_into().unwrap())
}

pub fn count(d: &[u8]) -> u32 {
    word(d, 8)
}
pub fn inserted(d: &[u8]) -> u32 {
    word(d, 12)
}

// 新树的根环可分期扩容，首次写入某槽前必须已经分配该槽。
fn state(d: &[u8]) -> Result<(u32, u32, u32), ProgramError> {
    if !(ROOTS..=SIZE).contains(&d.len()) {
        return Err(InvalidAccountData);
    }
    let (n, i, batches) = (count(d), inserted(d), word(d, 16));
    if n > 1 << DEPTH || i > n || n - i > 64 || batches > i || ROOTS + 32 * batches.min(256) as usize > d.len() {
        return Err(InvalidAccountData);
    }
    Ok((n, i, batches))
}

pub fn known(d: &[u8], root: &Hash) -> bool {
    let Ok((_, _, batches)) = state(d) else { return false };
    d[ROOTS..ROOTS + 32 * batches.min(256) as usize].chunks_exact(32).any(|v| v[0] == root[0] && v == root)
}

fn slot(index: u32) -> usize {
    QUEUE + 32 * (index as usize & 63)
}

pub fn push(d: &mut [u8], leaf: &Hash) -> ProgramResult {
    let (n, i, _) = state(d)?;
    if n == 1 << DEPTH || n - i == 64 {
        return Err(InvalidAccountData);
    }
    if *leaf == [0; 32] || !canonical(leaf) {
        return Err(InvalidInstructionData);
    }
    let p = slot(n);
    d[p..p + 32].copy_from_slice(leaf);
    d[8..12].copy_from_slice(&(n + 1).to_le_bytes());
    Ok(())
}

pub fn append(d: &mut [u8], n: u8) -> Result<Hash, ProgramError> {
    let (total, start, batches) = state(d)?;
    if n == 0 || n as u32 > total - start {
        return Err(InvalidInstructionData);
    }
    let dst = ROOTS + 32 * (batches as usize & 255);
    if dst + 32 > d.len() {
        return Err(InvalidAccountData);
    }
    let end = start + n as u32;
    let mut cur = [0; 32];
    for index in start..end {
        let p = slot(index);
        cur.copy_from_slice(&d[p..p + 32]);
        let mut j = index;
        let mut saved = false;
        for (level, &empty) in EMPTY.iter().enumerate() {
            let f = FRONT + 32 * level;
            if j & 1 == 1 {
                cur = node(d[f..f + 32].try_into().unwrap(), &cur);
            } else {
                // 只保存已填满的左子树。只有最后一片需要补空到根。
                if !saved {
                    d[f..f + 32].copy_from_slice(&cur);
                    if index + 1 < end {
                        break;
                    }
                    saved = true;
                }
                cur = node(&cur, &pack(empty));
            }
            j >>= 1;
        }
    }
    d[12..16].copy_from_slice(&end.to_le_bytes());
    d[16..20].copy_from_slice(&(batches + 1).to_le_bytes());
    d[dst..dst + 32].copy_from_slice(&cur);
    Ok(cur)
}
