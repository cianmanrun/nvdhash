use super::{field::*, hash, Hash, State};
include!("params.rs");

pub const HEIGHT: [usize; 5] = [17, 17, 17, 14, 11];
pub const A: usize = 424 + 100 * 24;
pub const B: usize = 47 * 24 + 64 + 1536 + 8;
fn bytes(v: &[E]) -> &[u8] {
    // 只用于无填充的域元素或字节数组，两端都是小端。
    unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) }
}
pub fn word(v: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(v[8 * i..8 * i + 8].try_into().unwrap())
}
pub fn canonical(v: &[u8]) -> bool {
    (0..v.len() / 8).all(|i| word(v, i) < P)
}
pub fn ext(v: &[u8], i: usize) -> E {
    E(word(v, i * 3), word(v, i * 3 + 1), word(v, i * 3 + 2))
}
pub fn in_air(i: usize) -> bool {
    (7..45).contains(&i) || (49..87).contains(&i) || (i >= 91 && (i - 91) % 7 < 3)
}
fn draw(h: &Hash, i: usize) -> u64 {
    word(h, 3 - i).swap_bytes()
}
#[inline(never)]
fn sample(h: &mut Hash) -> E {
    let mut v = [0; 3];
    let mut n = 0;
    loop {
        for j in 0..4 {
            let x = draw(h, j);
            if x < P {
                v[n] = x;
                n += 1;
                if n == 3 {
                    return E(v[0], v[1], v[2]);
                }
            }
        }
        *h = hash(&[h]);
    }
}
#[inline(never)]
pub fn start(s: &mut State, a: &[u8]) -> Option<E> {
    let pv = &a[..328];
    for i in 0..41 {
        let p = word(pv, i);
        if p >= P || (i < 4 && p >> 40 != 0) || (((4..16).contains(&i) || i == 40) && p >> 32 != 0)
        {
            return None;
        }
    }
    if pv[160..192] == pv[192..224] || !canonical(&a[424..]) {
        return None;
    }
    for (i, off) in [392, 328, 360].iter().copied().enumerate() {
        s.roots[i].copy_from_slice(&a[off..off + 32])
    }
    let mut h = hash(&[&SEED0, &s.roots[1], pv]);
    let alpha = sample(&mut h);
    h = hash(&[&h, &s.roots[2], &s.roots[0]]);
    s.z = sample(&mut h);
    s.digest = h;
    let mut n = 0;
    for i in 0..147 {
        if in_air(i) {
            s.w[i] = ext(&a[424..], n);
            n += 1
        }
    }
    s.bits = 0;
    Some(alpha)
}
#[inline(never)]
pub fn seal(s: &mut State, b: &[u8]) -> bool {
    if !canonical(&b[..1128]) || !canonical(&b[1192..]) {
        return false;
    }
    let mut n = 0;
    for i in 0..147 {
        if !in_air(i) {
            s.w[i] = ext(b, n);
            n += 1
        }
    }
    let mut h = hash(&[&s.digest, &SEED1, bytes(&s.w)]);
    s.batch = sample(&mut h);
    for j in 0..2 {
        let k = 1128 + j * 32;
        s.roots[3 + j].copy_from_slice(&b[k..k + 32]);
        h = if j == 0 {
            hash(&[&h, &SEED2, &s.roots[3]])
        } else {
            hash(&[&h, &s.roots[4]])
        };
        s.beta[j] = sample(&mut h);
    }
    for i in 0..64 {
        s.coeff[i] = ext(&b[1192..], i)
    }
    h = hash(&[&h, &b[1192..B - 8]]);
    h = hash(&[&h, &b[B - 8..]]);
    if draw(&h, 0) & 0x1ffff != 0 {
        return false;
    }
    s.digest = h;
    for i in 0..35 {
        let t = (i + 1) % 4;
        if t == 0 {
            h = hash(&[&h])
        }
        s.index[i] = draw(&h, t) & 0x1ffff;
    }
    // AIR 验过的取值用完即覆写为查询用权重，避免双份常驻。
    s.d = [ZERO; 2];
    let mut w = ONE;
    for i in 0..147 {
        let t = usize::from((49..91).contains(&i));
        s.d[t] = s.d[t] + s.w[i] * w;
        s.w[i] = w;
        w = w * s.batch;
    }
    true
}

#[inline(never)]
pub fn deep(s: &State, v: &[u8], i: usize) -> Option<(E, u64, u64)> {
    let mut a = s.d[0];
    let mut b = s.d[1];
    for j in 0..7 {
        a = a - s.w[j].scale(word(v, j))
    }
    for j in 0..42 {
        let x = word(v, 11 + j);
        a = a - s.w[7 + j].scale(x);
        b = b - s.w[49 + j].scale(x);
    }
    for j in 0..8 {
        for k in 0..7 {
            a = a - s.w[91 + j * 7 + k].scale(word(v, 57 + j * 11 + k))
        }
    }
    let mut t = s.index[i];
    let mut rev = 0;
    for _ in 0..17 {
        rev = rev * 2 + (t & 1);
        t >>= 1
    }
    let x = pow(LDE, rev);
    let shift = E(gold_mul(7, x), 0, 0);
    let (p, q) = (s.z - shift, s.z.scale(G) - shift);
    let pq = p * q;
    if pq == ZERO {
        return None;
    }
    // 两个 DEEP 分母和折叠用的 x 共用一次逆。
    let inv = pq.scale(x).inv_cubic();
    Some(((a * q + b * p) * inv.scale(x), x, (pq * inv).0))
}
#[inline(never)]
pub fn fold(v: &[u8], pos: usize, y: E, beta: E, ix: u64) -> (Hash, E) {
    let mut row = [ZERO; 8];
    let mut j = 0;
    for (k, r) in row.iter_mut().enumerate() {
        if k == pos {
            *r = y
        } else {
            *r = ext(v, j);
            j += 1
        }
    }
    let h = hash(&[bytes(&row), &v[168..]]);
    let w = OMEGA[((pos & 1) << 2) | (pos & 2) | (pos >> 2)];
    let mut t = beta.scale(gold_mul(ix, w));
    for n in [4, 2, 1] {
        for k in 0..n {
            let (a, b) = (row[2 * k], row[2 * k + 1]);
            let ratio = if k == 0 {
                t
            } else {
                t.scale(OMEGA[8 - (k & 1) * 2 - (k >> 1)])
            };
            row[k] = a + b + (a - b) * ratio;
        }
        if n > 1 {
            t = t * t
        }
    }
    (h, row[0].scale(P - (P - 1) / 8))
}
pub fn eighth(mut x: u64) -> u64 {
    for _ in 0..3 {
        x = gold_mul(x, x)
    }
    x
}
#[inline(never)]
pub fn leaves(s: &State, i: usize, v: &[u8]) -> Option<[Hash; 5]> {
    if !canonical(v) {
        return None;
    }
    let (mut y, mut x, mut inv) = deep(s, v, i)?;
    let mut h = [
        hash(&[&v[..88]]),
        hash(&[&v[88..456]]),
        hash(&[&v[456..1160]]),
        [0; 32],
        [0; 32],
    ];
    for j in 0..2 {
        let off = 1160 + 200 * j;
        (h[3 + j], y) = fold(
            &v[off..off + 200],
            ((s.index[i] >> (3 * j)) & 7) as usize,
            y,
            s.beta[j],
            inv,
        );
        x = eighth(x);
        if j == 0 {
            inv = eighth(inv)
        }
    }
    let mut p = s.coeff[63];
    for j in (0..63).rev() {
        p = p.scale(x) + s.coeff[j]
    }
    if p != y {
        return None;
    }
    Some(h)
}
#[inline(never)]
pub fn query(s: &State, i: usize, v: &[u8]) -> bool {
    if v.len() != 3672 {
        return false;
    }
    let Some(h) = leaves(s, i, &v[..1560]) else {
        return false;
    };
    let mut ptr = 1560;
    for j in 0..5 {
        let mut a = h[j];
        let mut k = s.index[i] >> (17 - HEIGHT[j]);
        for _ in 2..HEIGHT[j] {
            let b = &v[ptr..ptr + 32];
            a = if k & 1 == 0 {
                hash(&[&a, b])
            } else {
                hash(&[b, &a])
            };
            ptr += 32;
            k >>= 1;
        }
        if k > 3 || a != s.cap[4 * j + k as usize] {
            return false;
        }
    }
    true
}
