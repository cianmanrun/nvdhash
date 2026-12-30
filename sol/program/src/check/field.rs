use core::ops::{Add, Mul, Sub};
pub const P: u64 = 0xffff_ffff_0000_0001;
const M: u64 = 0xffff_ffff;

#[inline(always)]
fn add(x: u64, y: u64) -> u64 {
    let (a, c) = x.overflowing_add(y);
    if c || a >= P {
        a.wrapping_add(M)
    } else {
        a
    }
}
#[inline(always)]
fn sub(x: u64, y: u64) -> u64 {
    let (a, c) = x.overflowing_sub(y);
    if c {
        a.wrapping_sub(M)
    } else {
        a
    }
}

// 2^64 = 2^32-1，2^96 = -1。低半字可大于等于 P。
#[inline(never)]
pub fn gold_mul(x: u64, y: u64) -> u64 {
    // 任务 11 实测：按两个 32 位半字展开比 u128 乘法消耗更少 CU。
    let (lo, hi) = {
        let (a, b, c, d) = (x & M, x >> 32, y & M, y >> 32);
        let ac = a * c;
        let t = b * c + (ac >> 32);
        let u = a * d + (t & M);
        ((u << 32) | (ac & M), b * d + (t >> 32) + (u >> 32))
    };
    add(sub(lo, hi >> 32), (hi & M) * M)
}

#[inline(never)]
pub fn pow(mut a: u64, mut n: u64) -> u64 {
    let mut t = 1;
    while n != 0 {
        if n & 1 == 1 {
            t = gold_mul(t, a)
        }
        a = gold_mul(a, a);
        n >>= 1;
    }
    t
}

#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
#[repr(C)]
pub struct E(pub u64, pub u64, pub u64);
pub const ONE: E = E(1, 0, 0);
pub const ZERO: E = E(0, 0, 0);
impl Add for E {
    type Output = E;
    #[inline(always)]
    fn add(self, y: E) -> E {
        E(add(self.0, y.0), add(self.1, y.1), add(self.2, y.2))
    }
}
impl Sub for E {
    type Output = E;
    #[inline(always)]
    fn sub(self, y: E) -> E {
        E(sub(self.0, y.0), sub(self.1, y.1), sub(self.2, y.2))
    }
}
impl Mul for E {
    type Output = E;
    #[inline(never)]
    fn mul(self, y: E) -> E {
        // Karatsuba，u³=u+1。
        let (E(a, b, c), E(d, e, f)) = (self, y);
        let (ad, be, cf) = (gold_mul(a, d), gold_mul(b, e), gold_mul(c, f));
        let cross = |x, y, z, w, p, q| sub(sub(gold_mul(add(x, y), add(z, w)), p), q);
        let h = cross(b, c, e, f, be, cf);
        E(
            add(ad, h),
            add(add(cross(a, b, d, e, ad, be), h), cf),
            add(add(cross(a, c, d, f, ad, cf), be), cf),
        )
    }
}
impl E {
    #[inline(never)]
    pub fn scale(self, y: u64) -> E {
        E(
            gold_mul(self.0, y),
            gold_mul(self.1, y),
            gold_mul(self.2, y),
        )
    }
    #[inline(never)]
    pub fn squares(mut self, n: usize) -> E {
        for _ in 0..n {
            self = self * self
        }
        self
    }
    #[inline(never)]
    pub fn inv_cubic(self) -> E {
        let E(a, b, c) = self;
        let t = add(a, c);
        let u = sub(gold_mul(t, t), gold_mul(b, add(b, c)));
        let v = sub(gold_mul(c, c), gold_mul(a, b));
        let w = sub(gold_mul(b, b), gold_mul(c, t));
        let n = add(add(gold_mul(a, u), gold_mul(c, v)), gold_mul(b, w));
        // 指数为 (2^31-1)*2^33 + (2^32-1)。
        let sq = |mut x, k| {
            for _ in 0..k {
                x = gold_mul(x, x)
            }
            x
        };
        let mut s = n;
        for k in [1, 3, 7, 15] {
            let t = gold_mul(sq(s, k), s);
            s = gold_mul(gold_mul(t, t), n);
        }
        let r = gold_mul(gold_mul(s, s), n);
        E(u, v, w).scale(gold_mul(sq(s, 33), r))
    }
}
