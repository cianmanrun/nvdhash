use super::air::{
    BASE, DIR, MEM, POS, ROWS, SK, columns, high, input_path, low, round_row, rounds, step,
};
use p3_air::{Air, AirBuilder, BaseAir, WindowAccess};
use p3_field::{Field, PrimeCharacteristicRing, PrimeField64};
use p3_goldilocks::Goldilocks as F;
use p3_matrix::dense::RowMajorMatrix;
use std::{array::from_fn, borrow::Cow};

pub struct Day;
pub const WORDS: usize = 16 + 20 * 4;
const WIDTH: usize = 28;
const Q: usize = 26;
const BIT: usize = 27;
const EVENTS: [&[usize]; 13] = [
    &[0],
    &[1],
    &[2],
    &[3],
    &[4],
    &[24],
    &[25],
    &[26],
    &[27],
    &[28],
    &[29],
    &[30],
    &[31],
];

impl BaseAir<F> for Day {
    fn width(&self) -> usize {
        WIDTH
    }
    fn num_public_values(&self) -> usize {
        13
    }
    fn num_periodic_columns(&self) -> usize {
        11 + EVENTS.len() + 1
    }
    fn periodic_columns(&self) -> Cow<'_, [Vec<F>]> {
        let mut p = columns(&EVENTS);
        let mut half = vec![F::ZERO; ROWS];
        half[16] = F::ONE;
        p.push(half);
        Cow::Owned(p)
    }
}

impl<AB: AirBuilder<F = F>> Air<AB> for Day {
    fn eval(&self, b: &mut AB) {
        let main = b.main();
        let x = main.current_slice();
        let y = main.next_slice();
        let p: Vec<AB::Expr> = b.periodic_values().iter().map(|v| (*v).into()).collect();
        let u: Vec<AB::Expr> = b.public_values().iter().map(|v| (*v).into()).collect();
        rounds(b, x, y, &p);
        let pv = |i: usize| u[i].clone();
        let event = |i: usize| p[11 + i].clone();
        let [
            owner,
            part,
            cap,
            asset,
            leaf,
            root,
            key,
            nf,
            lo,
            hi,
            lock,
            diff,
            done,
        ] = from_fn(event);
        let end = p[10].clone();
        let path = end.clone() + leaf.clone() - (0..EVENTS.len()).map(event).sum::<AB::Expr>();
        let one = AB::Expr::ONE;
        let keep = one.clone() - cap.clone() - asset.clone() - leaf.clone() - nf.clone();
        for i in 0..4 {
            b.assert_eq(y[SK + i], x[SK + i]);
            // 先存金额、解锁日和借位，再存 cap 和原始叶子。
            b.assert_eq(
                (one.clone() - asset.clone() - nf.clone()) * y[MEM + i],
                keep.clone() * x[MEM + i] + cap.clone() * x[4 + i] + leaf.clone() * x[i],
            );
            let mut left = (done.clone() + root.clone()) * x[SK + i]
                + (owner.clone() + part.clone() + asset.clone()) * x[i]
                + key.clone() * x[MEM + i]
                + leaf.clone() * (x[i] - x[4 + i])
                + path.clone() * (x[4 + i] - x[DIR] * (y[i + 4] - y[i]));
            let mut right = asset.clone() * x[MEM + i] + key.clone() * x[4 + i];
            if i == 0 {
                left += cap.clone() * pv(0);
                right += root.clone() * x[POS];
            }
            if i == 1 {
                right += root.clone() * pv(8);
            }
            if i == 2 {
                right += root.clone() * pv(3);
            }
            if i == 3 {
                left += cap.clone() * x[MEM + 2];
                right += done.clone()
                    + owner.double()
                    + part.clone() * F::from_u8(3)
                    + cap.clone() * F::from_u8(4)
                    + root.clone() * F::from_u8(6);
            } else {
                right += owner.clone() * y[4 + i];
                if i < 2 {
                    right += cap.clone() * x[MEM + i];
                }
            }
            b.assert_eq(end.clone() * y[i], left);
            b.assert_eq((end.clone() - path.clone()) * y[i + 4], right);
            b.assert_zero(root.clone() * (x[4 + i] - pv(4 + i)));
            b.assert_zero(nf.clone() * (x[i] - pv(9 + i)));
        }
        b.assert_bool(x[DIR]);
        b.assert_eq(
            y[POS],
            (one.clone() - done.clone()) * x[POS]
                + path * (x[DIR] * F::from_u32(1 << 20) - x[POS]).halve(),
        );

        // 整个 u64 在域内会绕回。逐格减法只允许低位借一次，高位结果必须是 u32。
        let borrow = x[MEM + 3];
        b.assert_zero(lock.clone() * borrow * (borrow - F::ONE));
        let d0 = x[MEM] - pv(1) + borrow * F::from_u64(BASE);
        let d1 = x[MEM + 1] - pv(2) - borrow;
        let days = x[MEM + 2] - pv(3) - F::ONE;
        b.assert_zero(asset.clone() * (pv(0) * y[MEM + 3] - F::ONE));
        // 末五块和第零块依次拆金额、解锁日、金额差和天差，天差只允许 16 位。
        b.assert_bool(x[BIT]);
        b.assert_zero(end.clone() * (x[Q] - x[BIT]));
        b.assert_zero(p[11 + EVENTS.len()].clone() * x[Q]);
        b.assert_eq(
            y[Q],
            (one - end) * (x[Q] - x[BIT]).halve()
                + nf * y[MEM]
                + lo * x[MEM + 1]
                + hi * x[MEM + 2]
                + lock * d0
                + diff * d1
                + done * days
                + owner * pv(0)
                + part * pv(1)
                + cap * pv(2)
                + asset * pv(3)
                + leaf * pv(8),
        );
    }
}

pub fn witness(data: &[u64]) -> (RowMajorMatrix<F>, Vec<F>) {
    assert_eq!(data.len(), WORDS);
    assert!(data.iter().all(|&x| x < F::ORDER_U64));
    let v = data.iter().copied().map(F::new).collect::<Vec<_>>();
    let sk = v[..4].try_into().unwrap();
    let token = [v[4], F::ZERO, F::ZERO, v[7]];
    let amount = [v[5], v[6], F::ZERO];
    let index = data[8] as u32;
    let mut blocks = Vec::with_capacity(32);
    let (_, leaf, root) = input_path(&mut blocks, sk, token, &amount, &v[10..13], index, &v[16..]);
    let key = high(step(&mut blocks, sk, [v[8], v[9], v[15], F::from_u8(6)]));
    let nf = low(step(&mut blocks, leaf, key));
    let mut pv = vec![v[4], v[13], v[14], v[15]];
    pv.extend(root);
    pv.push(v[9]);
    pv.extend(nf);
    blocks.resize(32, [F::ZERO; 8]);

    let borrow = F::from_bool(data[5] < data[13]);
    let mut ranges = [F::ZERO; 32];
    ranges[0] = v[7] - v[15] - F::ONE;
    ranges[1..5].copy_from_slice(&pv[..4]);
    ranges[5] = v[9];
    ranges[27..30].copy_from_slice(&v[5..8]);
    ranges[30] = v[5] - v[13] + borrow * F::from_u64(BASE);
    ranges[31] = v[6] - v[14] - borrow;
    let mut rows = Vec::with_capacity(ROWS * WIDTH);
    let mut pos = 0;
    for (block, &start) in blocks.iter().enumerate() {
        let mem = match block {
            0..=2 | 27..=31 => [v[5], v[6], v[7], borrow],
            3 => high(blocks[4]),
            4 => [
                F::ZERO,
                F::ZERO,
                F::ZERO,
                v[4].try_inverse().unwrap_or(F::ZERO),
            ],
            _ => leaf,
        };
        let mut state = start;
        let mut q = ranges[block].as_canonical_u64();
        for round in 0..32 {
            let mut row = [F::ZERO; WIDTH];
            round_row(&mut row, &mut state, round);
            row[SK..MEM].copy_from_slice(&sk);
            row[MEM..DIR].copy_from_slice(&mem);
            row[POS] = F::from_u32(pos);
            row[Q] = F::new(q);
            row[BIT] = F::new(q & 1);
            q >>= 1;
            if round == 31 && (4..24).contains(&block) {
                let dir = (index >> (block - 4)) & 1;
                row[DIR] = F::from_u32(dir);
                pos = (pos >> 1) | (dir << 19);
            }
            rows.extend(row);
        }
    }
    (RowMajorMatrix::new(rows, WIDTH), pv)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn sample() -> [u64; WORDS] {
    let mut d = [0; WORDS];
    d[..16].copy_from_slice(&[
        7, 8, 9, 10, 2, 1, 2, 20800, 0xa5555, 3, 21, 22, 23, 2, 1, 20799,
    ]);
    for (i, x) in d[16..].iter_mut().enumerate() {
        *x = i as u64 + 30;
    }
    d
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::air;
    use p3_air::check_all_constraints;

    fn valid(t: &RowMajorMatrix<F>, p: &[F]) -> bool {
        check_all_constraints(&Day, t, p, Some(1))
            .failures
            .is_empty()
    }

    #[test]
    fn statement() {
        let d = sample();
        let (mut t, mut p) = witness(&d);
        assert!(
            valid(&t, &p),
            "{:?}",
            check_all_constraints(&Day, &t, &p, Some(8)).failures
        );
        for i in 0..p.len() {
            p[i] += F::ONE;
            assert!(!valid(&t, &p), "public {i}");
            p[i] -= F::ONE;
        }
        for (r, c) in [
            (0, SK),
            (95, MEM),
            (95, MEM + 2),
            (96, 6),
            (127, MEM),
            (159, DIR),
            (160, 4),
            (800, POS),
            (800, 7),
            (831, MEM),
            (30 * 32, BIT),
            (31 * 32, Q),
        ] {
            t.values[r * WIDTH + c] += F::ONE;
            assert!(!valid(&t, &p), "row {r}, col {c}");
            t.values[r * WIDTH + c] -= F::ONE;
        }
        for i in [0, 10, 16, 95] {
            let mut other = d;
            other[i] += 1;
            let (t, mut q) = witness(&other);
            q[4..8].copy_from_slice(&p[4..8]);
            assert!(!valid(&t, &q), "owner or path {i}");
        }
    }

    #[test]
    fn ranges() {
        let max = BASE - 1;
        let mut d = sample();
        for (i, x) in [
            (4, 0),
            (4, BASE),
            (5, BASE),
            (6, BASE),
            (7, BASE),
            (8, 1 << 20),
            (9, BASE),
            (13, BASE),
            (14, BASE),
            (15, BASE),
            (7, d[15]),
            (7, d[15] - 1),
            (7, d[15] + 65537),
            (6, 1),
            (14, 3),
        ] {
            let mut bad = d;
            bad[i] = x;
            let (t, p) = witness(&bad);
            assert!(!valid(&t, &p), "word {i} = {x}");
        }
        d[7] = d[15] + 65536;
        d[8] = (1 << 20) - 1;
        d[5..7].fill(max);
        for tier in [[0, 0], [max, max]] {
            d[13..15].copy_from_slice(&tier);
            let (t, p) = witness(&d);
            assert!(valid(&t, &p));
        }
        for (unlock, day) in [(BASE, max), (0, F::ORDER_U64 - 1)] {
            let mut bad = d;
            bad[7] = unlock;
            bad[15] = day;
            let (t, p) = witness(&bad);
            assert!(!valid(&t, &p));
        }
        // 两格连起来恰为域模数，单个域元素会把这个门槛当成零。
        d[5..7].fill(0);
        d[13..15].copy_from_slice(&[1, max]);
        let (mut t, p) = witness(&d);
        assert!(!valid(&t, &p));
        for (r, row) in t.values.chunks_exact_mut(WIDTH).enumerate() {
            match r / 32 {
                0..=2 | 27..=31 => row[MEM + 3] = -F::new(max),
                _ => {}
            }
            if r / 32 >= 30 {
                row[Q] = F::ZERO;
                row[BIT] = F::ZERO;
            }
        }
        assert!(!valid(&t, &p));
    }

    #[test]
    fn positions() {
        // 同叶在相邻位置的根相同，但不能共用额度标记。换根也不能重复领。
        let mut d = sample();
        d[8] = 0;
        let (t, _) = witness(&d);
        for i in 0..4 {
            d[16 + i] = t.values[160 * WIDTH + i].as_canonical_u64();
        }
        let (t, p) = witness(&d);
        assert!(valid(&t, &p));
        d[8] = 1;
        let (t, mut q) = witness(&d);
        assert!(valid(&t, &q));
        assert_eq!(p[4..8], q[4..8]);
        assert_ne!(p[9..13], q[9..13]);
        q[9..13].copy_from_slice(&p[9..13]);
        assert!(!valid(&t, &q));
        d[8] = 0;
        d[95] += 1;
        let (t, q) = witness(&d);
        assert!(valid(&t, &q));
        assert_ne!(p[4..8], q[4..8]);
        assert_eq!(p[9..13], q[9..13]);
    }

    #[test]
    fn nullifiers() {
        let mut d = sample();
        d[7] = 30;
        d[15] = 0;
        let (t, mut p) = witness(&d);
        assert!(valid(&t, &p));
        // 同一张叶子、位置、树号，day = 0 时两种输入只差末格标记。
        let mut s = air::sample();
        s[..4].copy_from_slice(&d[..4]);
        s[4] = d[4];
        s[7] = d[7];
        s[8] = 0;
        s[20] = d[9];
        s[25] = d[8];
        s[26..28].copy_from_slice(&d[5..7]);
        s[29..32].copy_from_slice(&d[10..13]);
        s[32..112].copy_from_slice(&d[16..]);
        s[112..114].copy_from_slice(&d[5..7]);
        let (st, mut sp) = air::witness(&s);
        assert_eq!(p[4..8], sp[16..20]);
        assert_ne!(p[9..13], sp[20..24]);
        assert!(
            check_all_constraints(&air::Pool(2), &st, &sp, Some(1))
                .failures
                .is_empty()
        );
        for i in [9, 15] {
            let mut next = d;
            next[i] += 1;
            let (t, mut q) = witness(&next);
            assert_eq!(p[4..8], q[4..8]);
            assert_ne!(p[9..13], q[9..13]);
            q[9..13].copy_from_slice(&p[9..13]);
            assert!(!valid(&t, &q));
        }
        p[9..13].swap_with_slice(&mut sp[20..24]);
        assert!(!valid(&t, &p));
        assert!(
            !check_all_constraints(&air::Pool(2), &st, &sp, Some(1))
                .failures
                .is_empty()
        );
    }
}
