use super::{corev::*, field::*, State};

#[inline(never)]
fn bases(r: &mut [E; REGS], z: E, zh: E) -> bool {
    let mut d = [ZERO; LOCAL - 1];
    d[0] = z - ONE;
    d[1] = z - E(LAST, 0, 0);
    r[LOCAL - 1] = d[1];
    let z2 = z * z;
    let z64 = z2.squares(5);
    for (i, &(period, c)) in DEN.iter().enumerate() {
        let v = match period {
            32 => z64,
            1024 => z2,
            _ => z,
        };
        d[i + 2] = v.scale(c) - E(period, 0, 0);
    }
    let mut product = ONE;
    for i in 0..d.len() {
        r[i] = product;
        product = product * d[i];
    }
    if product == ZERO {
        return false;
    }
    let mut inv = product.inv_cubic() * zh;
    for i in (0..d.len()).rev() {
        r[i] = r[i] * inv;
        inv = inv * d[i];
    }
    true
}
#[inline(never)]
fn quotient(s: &State, zn: E) -> E {
    let mut sum = ZERO;
    for i in 0..8 {
        let mut term = ONE;
        for j in 0..8 {
            if i != j {
                term = term * (zn - E(POINTS[j], 0, 0))
            }
        }
        let k = 91 + 7 * i;
        let val = s.w[k] + s.w[k + 1] * E(0, 1, 0) + s.w[k + 2] * E(0, 0, 1);
        sum = sum + val * term.scale(WEIGHT[i]);
    }
    sum
}
#[inline(never)]
pub fn air(s: &State, pv: &[u8], alpha: E, r: &mut [E; REGS]) -> bool {
    let zn = s.z.squares(11);
    let zh = zn - ONE;
    if zh == ZERO || !bases(r, s.z, zh) {
        return false;
    }
    for j in 0..38 {
        r[LOCAL + j] = s.w[7 + j];
        r[LOCAL + 38 + j] = s.w[49 + j];
    }
    for j in 0..41 {
        r[LOCAL + 76 + j] = E(word(pv, j), 0, 0)
    }
    for (i, &x) in LIT.iter().enumerate() {
        r[LOCAL + 117 + i] = E(x, 0, 0)
    }
    for (i, &op) in CODE.iter().enumerate() {
        let a = r[((op >> 11) & 2047) as usize];
        let b = r[(op & 2047) as usize];
        r[DEST + i] = match op >> 22 {
            0 => a + b,
            1 => a - b,
            2 => a * b,
            3 => a * alpha + b,
            _ => a.scale(b.0),
        };
    }
    r[REGS - 1] == quotient(s, zn) * zh
}
