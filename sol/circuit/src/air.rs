use p3_air::{Air, AirBuilder, BaseAir, WindowAccess};
use p3_field::{PrimeCharacteristicRing, PrimeField64};
use p3_goldilocks::{
    GOLDILOCKS_POSEIDON2_RC_8_EXTERNAL_FINAL as FINAL,
    GOLDILOCKS_POSEIDON2_RC_8_EXTERNAL_INITIAL as INITIAL,
    GOLDILOCKS_POSEIDON2_RC_8_INTERNAL as INTERNAL,
    GenericPoseidon2LinearLayersGoldilocks as Layers, Goldilocks as F,
    default_goldilocks_poseidon2_8,
};
use p3_matrix::dense::RowMajorMatrix;
use p3_poseidon2::GenericPoseidon2LinearLayers;
use p3_symmetric::Permutation;
use std::{array::from_fn, borrow::Cow};

pub struct Pool(pub usize);
pub(super) type Digest = [F; 4];
pub(super) type State = [F; 8];
pub(super) const ROWS: usize = 1024;
const PK: usize = 33;
const PAD: usize = 37;
const WIDTH: usize = 38;
pub(super) const SK: usize = 16;
pub(super) const MEM: usize = 20;
pub(super) const DIR: usize = 24;
pub(super) const POS: usize = 25;
const Q: usize = 26;
const BIT: usize = 29;
const BAL: usize = 30;
pub(super) const BASE: u64 = 1 << 32;

fn rc(round: usize) -> State {
    match round {
        1..=4 => INITIAL[round - 1],
        5..=26 => {
            let mut a = [F::ZERO; 8];
            a[0] = INTERNAL[round - 5];
            a
        }
        27..=30 => FINAL[round - 27],
        _ => [F::ZERO; 8],
    }
}

// 每次置换的第 31 行连接下一次置换。省去 Merkle 脉冲，由其余事件取补集。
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
    &[29],
    &[30],
    &[31],
    &[28],
];

pub(super) fn columns(events: &[&[usize]]) -> Vec<Vec<F>> {
    let mut columns = vec![vec![F::ZERO; 32]; 11];
    for r in 0..32 {
        for (col, c) in columns.iter_mut().zip(rc(r)) {
            col[r] = c;
        }
        columns[8][r] = F::from_bool(r == 0);
        columns[9][r] = F::from_bool((5..=26).contains(&r));
        columns[10][r] = F::from_bool(r == 31);
    }
    for &events in events {
        let mut v = vec![F::ZERO; ROWS];
        for &b in events {
            v[b * 32 + 31] = F::ONE;
        }
        columns.push(v);
    }
    columns
}

impl BaseAir<F> for Pool {
    fn width(&self) -> usize {
        WIDTH
    }
    fn num_public_values(&self) -> usize {
        41
    }
    fn num_periodic_columns(&self) -> usize {
        11 + EVENTS.len() + 2 * (self.0 - 1)
    }

    fn periodic_columns(&self) -> Cow<'_, [Vec<F>]> {
        assert!(matches!(self.0, 1 | 2));
        let mut columns = columns(&EVENTS);
        if self.0 == 2 {
            for b in [26, 31] {
                let mut v = vec![F::ZERO; 2 * ROWS];
                v[ROWS + b * 32 + 31] = F::ONE;
                columns.push(v);
            }
        }
        Cow::Owned(columns)
    }
}

pub(super) fn rounds<AB: AirBuilder<F = F>>(
    b: &mut AB,
    x: &[AB::Var],
    y: &[AB::Var],
    p: &[AB::Expr],
) {
    let s = |i: usize| p[i].clone();
    let one = AB::Expr::ONE;
    let full = one.clone() - s(8) - s(9) - s(10);
    // 用一列三次幂把 x^7 写成 x*(x^3)^2，含轮选择器的最高次数为 4。
    let seventh: [AB::Expr; 8] = from_fn(|i| {
        let t = x[i] + s(i);
        b.assert_eq(x[8 + i], t.cube());
        t * (x[8 + i] * x[8 + i])
    });
    let mut ext = from_fn(|i| s(8) * x[i] + full.clone() * seventh[i].clone());
    let mut int = from_fn(|i| x[i].into());
    int[0] = seventh[0].clone();
    <Layers as GenericPoseidon2LinearLayers<8>>::external_linear_layer(&mut ext);
    <Layers as GenericPoseidon2LinearLayers<8>>::internal_linear_layer(&mut int);
    for i in 0..8 {
        b.assert_eq(
            (one.clone() - s(10)) * y[i],
            ext[i].clone() + s(9) * int[i].clone(),
        );
    }
}

impl<AB: AirBuilder<F = F>> Air<AB> for Pool {
    fn eval(&self, b: &mut AB) {
        let main = b.main();
        let x = main.current_slice();
        let y = main.next_slice();
        let p: Vec<AB::Expr> = b.periodic_values().iter().map(|v| (*v).into()).collect();
        let u: Vec<AB::Expr> = b.public_values().iter().map(|v| (*v).into()).collect();
        let s = |i: usize| p[i].clone();
        let pv = |i: usize| u[i].clone();
        let one = AB::Expr::ONE;
        rounds(b, x, y, &p);
        let event = |i: usize| s(11 + i);
        let [
            owner,
            part,
            input,
            asset,
            leaf,
            root,
            key,
            nf,
            trade,
            output,
            combine,
            done,
            change,
        ] = from_fn(event);
        let path = s(10) + leaf.clone() - (0..EVENTS.len()).map(event).sum::<AB::Expr>();
        let amounts = input.clone() + change.clone();
        let h1 = owner.clone() + nf.clone() + trade.clone();

        let keep = one.clone() - done.clone();
        let real = one.clone() - x[PAD];
        b.assert_bool(x[PAD]);
        b.assert_zero(keep.clone() * (y[PAD] - x[PAD]));
        for i in 0..4 {
            // 同一把钥匙同时约束两个输入、两个找零及未知数量的成交输出。
            b.assert_eq(y[SK + i], x[SK + i]);
            b.assert_eq(
                (keep.clone() - combine.clone()) * (y[PK + i] - x[PK + i]),
                owner.clone() * (x[i] - x[PK + i]),
            );
            let saved = change.clone() * (x[i] - x[MEM + i])
                + input.clone() * (x[4 + i] - x[MEM + i])
                + (leaf.clone() + output.clone()) * (x[i] - x[MEM + i]);
            b.assert_eq(
                (keep.clone() - combine.clone()) * (y[MEM + i] - x[MEM + i]),
                saved,
            );

            let lo = (done.clone() + root.clone()) * x[SK + i]
                + owner.clone() * x[i]
                + (nf.clone() + trade.clone()) * x[PK + i]
                + part.clone() * x[i]
                + amounts.clone() * pv(i)
                + asset.clone() * x[i]
                + (key.clone() + combine.clone()) * x[MEM + i]
                + output.clone() * x[MEM + i]
                + leaf.clone() * (x[i] - x[4 + i])
                + path.clone() * (x[4 + i] - x[DIR] * (y[i + 4] - y[i]));
            let mut hi = asset.clone() * x[MEM + i] + (key.clone() + combine.clone()) * x[4 + i];
            if i == 0 {
                hi += root.clone() * x[POS];
            }
            if i == 1 {
                hi += root.clone() * pv(40);
            }
            if i == 3 {
                hi += done.clone()
                    + h1.double()
                    + (part.clone() + output.clone()) * F::from_u8(3)
                    + amounts.clone() * F::from_u8(4)
                    + root.clone() * F::from_u8(5);
            } else {
                hi += (amounts.clone() + h1.clone()) * y[4 + i];
                b.assert_zero(input.clone() * x[PAD] * y[4 + i]);
            }
            b.assert_eq(s(10) * y[i], lo);
            b.assert_eq((s(10) - path.clone()) * y[i + 4], hi);
            b.assert_zero(root.clone() * real.clone() * (x[4 + i] - pv(16 + i)));
            b.assert_eq(
                (nf.clone() + done.clone() + trade.clone()) * x[i],
                nf.clone() * pv(20 + i)
                    + s(24) * (pv(24 + i) - pv(20 + i))
                    + done.clone() * pv(28 + i)
                    + s(25) * (pv(32 + i) - pv(28 + i))
                    + trade.clone() * pv(36 + i),
            );
        }
        b.assert_bool(x[DIR]);
        b.assert_eq(
            y[POS],
            keep * x[POS] + path * (x[DIR] * F::from_u32(1 << 20) - x[POS]).halve(),
        );

        // 每个金额有三个 u32，复用接下来的 96 行逐位检查。
        let shift = s(10) - amounts.clone();
        b.assert_bool(x[BIT]);
        b.assert_zero(shift.clone() * (x[Q] - x[BIT]));
        b.assert_eq(
            y[Q],
            amounts.clone() * y[4]
                + shift.clone() * x[Q + 1]
                + (one.clone() - s(10)) * (x[Q] - x[BIT]).halve(),
        );
        b.assert_eq(
            y[Q + 1],
            amounts.clone() * y[5] + shift * x[Q + 2] + (one.clone() - s(10)) * x[Q + 1],
        );
        b.assert_eq(y[Q + 2], amounts * y[6] + (one - s(10)) * x[Q + 2]);

        let mut carry = AB::Expr::ZERO;
        for i in 0..3 {
            b.when_first_row().assert_eq(x[BAL + i], -pv(4 + i));
            b.when_transition().assert_eq(
                y[BAL + i] - x[BAL + i],
                (input.clone() - change.clone()) * y[4 + i],
            );
            let mut total = x[BAL + i] + carry;
            carry = AB::Expr::ZERO;
            if i < 2 {
                let k = [PK, MEM][i];
                b.when_last_row().assert_bools([x[k], x[k + 1], x[k + 2]]);
                carry = x[k] + x[k + 1] * F::TWO + x[k + 2] * F::from_u8(4) - F::from_u8(3);
                total -= carry.clone() * F::from_u64(BASE);
            }
            b.when_last_row().assert_zero(total);
        }
    }
}
fn join(a: Digest, b: Digest) -> State {
    [a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]]
}

pub(super) fn low(x: State) -> Digest {
    x[..4].try_into().unwrap()
}
pub(super) fn high(x: State) -> Digest {
    x[4..].try_into().unwrap()
}

fn perm(x: State) -> State {
    default_goldilocks_poseidon2_8().permute(x)
}
pub(super) fn step(blocks: &mut Vec<State>, data: Digest, cap: Digest) -> State {
    let x = join(data, cap);
    blocks.push(x);
    perm(x)
}

fn branch(node: Digest, sibling: Digest, right: bool) -> State {
    if right {
        join(sibling, node)
    } else {
        join(node, sibling)
    }
}

pub(super) fn round_row(row: &mut [F], state: &mut State, round: usize) {
    row[..8].copy_from_slice(state);
    let c = rc(round);
    for i in 0..8 {
        row[8 + i] = (state[i] + c[i]).cube();
    }
    match round {
        0 => <Layers as GenericPoseidon2LinearLayers<8>>::external_linear_layer(state),
        5..=26 => {
            state[0] = (state[0] + c[0]) * row[8].square();
            <Layers as GenericPoseidon2LinearLayers<8>>::internal_linear_layer(state);
        }
        31 => {}
        _ => {
            for i in 0..8 {
                state[i] = (state[i] + c[i]) * row[8 + i].square();
            }
            <Layers as GenericPoseidon2LinearLayers<8>>::external_linear_layer(state);
        }
    }
}

fn emit(rows: &mut Vec<F>, blocks: &[State], index: u32, pad: F, balance: &mut [i64; 3]) {
    let mut pk = [F::ZERO; 4];
    let mut mem = pk;
    let mut pos = 0;
    let mut q = [0u32; 3];
    for (block, &start) in blocks.iter().enumerate() {
        let mut state = start;
        for round in 0..32 {
            let mut row = [F::ZERO; WIDTH];
            round_row(&mut row, &mut state, round);
            row[SK..MEM].copy_from_slice(&low(blocks[0]));
            row[PK..PAD].copy_from_slice(&pk);
            row[PAD] = pad;
            row[MEM..DIR].copy_from_slice(&mem);
            row[POS] = F::from_u32(pos);
            row[Q..BIT].copy_from_slice(&q.map(F::from_u32));
            row[BIT] = F::from_u32(q[0] & 1);
            row[BAL..PK].copy_from_slice(&balance.map(F::from_i64));
            q[0] >>= 1;
            if round == 31 {
                q = [q[1], q[2], 0];
                match block {
                    0 => pk = low(state),
                    29 => mem = low(state),
                    2 | 28 => {
                        mem = if block == 2 { high(state) } else { low(state) };
                        for i in 0..3 {
                            q[i] = blocks[block + 1][4 + i].as_canonical_u64() as u32;
                            balance[i] += if block == 2 {
                                q[i] as i64
                            } else {
                                -(q[i] as i64)
                            };
                        }
                    }
                    4 => mem = low(state),
                    30 => {
                        let mut carry = 0;
                        for (i, out) in [&mut pk, &mut mem].into_iter().enumerate() {
                            carry = (balance[i] + carry).div_euclid(BASE as i64);
                            for j in 0..3 {
                                out[j] = F::from_i64(((carry + 3) >> j) & 1);
                            }
                        }
                    }
                    _ => {}
                }
                if (4..24).contains(&block) {
                    let dir = (index >> (block - 4)) & 1;
                    row[DIR] = F::from_u32(dir);
                    pos = (pos >> 1) | (dir << 19);
                }
            }
            rows.extend(row);
        }
    }
}

fn tagged(t: u32) -> Digest {
    [F::ZERO, F::ZERO, F::ZERO, F::from_u32(t)]
}
fn domain(x: &[F], t: u32) -> Digest {
    [x[0], x[1], x[2], F::from_u32(t)]
}
pub(super) fn input_path(
    b: &mut Vec<State>,
    sk: Digest,
    token: Digest,
    amount: &[F],
    rho: &[F],
    index: u32,
    path: &[F],
) -> (Digest, Digest, Digest) {
    let pk = low(step(b, sk, tagged(1)));
    let part = low(step(b, pk, domain(rho, 2)));
    let cap = high(step(b, part, tagged(3)));
    let amount = low(step(b, token, domain(amount, 4)));
    let leaf = low(step(b, amount, cap));
    let mut node = leaf;
    for (j, s) in path.chunks_exact(4).enumerate() {
        let pair = branch(node, s.try_into().unwrap(), (index >> j) & 1 != 0);
        b.push(pair);
        node = high(perm(pair));
    }
    (pk, leaf, node)
}

pub const WORDS: usize = 4 + 16 + 1 + 3 + 2 * (2 + 3 + 3 + 80 + 3 + 3);
pub fn witness(data: &[u64]) -> (RowMajorMatrix<F>, Vec<F>) {
    assert_eq!(data.len(), WORDS);
    assert!(data.iter().all(|&x| x < F::ORDER_U64));
    let v = data.iter().copied().map(F::new).collect::<Vec<_>>();
    let sk = v[..4].try_into().unwrap();
    let mut public = vec![F::ZERO; 41];
    public[..16].copy_from_slice(&v[4..20]);
    public[40] = v[20];
    let token = public[..4].try_into().unwrap();
    let mut balance = from_fn(|i| -(data[8 + i] as i64));
    let mut rows = Vec::with_capacity(2 * ROWS * WIDTH);
    for (i, d) in v[24..].chunks_exact(94).enumerate() {
        let mut b = Vec::with_capacity(32);
        let pad = d[0];
        let index = d[1].as_canonical_u64() as u32;
        let (pk, leaf, node) = input_path(&mut b, sk, token, &d[2..5], &d[5..8], index, &d[8..88]);
        if pad == F::ZERO {
            public[16..20].copy_from_slice(&node);
        }
        let cap = high(step(
            &mut b,
            sk,
            [d[1], public[40], F::ZERO, F::from_u32(5)],
        ));
        let nf = low(step(&mut b, leaf, cap));
        let out = low(step(&mut b, pk, domain(&v[21..], 2)));
        let change = low(step(&mut b, pk, domain(&d[91..], 2)));
        let amount = low(step(&mut b, token, domain(&d[88..], 4)));
        let cap = high(step(&mut b, change, tagged(3)));
        let coin = low(step(&mut b, amount, cap));
        public[20 + 4 * i..24 + 4 * i].copy_from_slice(&nf);
        public[28 + 4 * i..32 + 4 * i].copy_from_slice(&coin);
        public[36..40].copy_from_slice(&out);
        assert_eq!(b.len(), 32);
        emit(&mut rows, &b, index, pad, &mut balance);
    }
    (RowMajorMatrix::new(rows, WIDTH), public)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn sample() -> [u64; WORDS] {
    let mut d = [0; WORDS];
    d[0] = 7;
    d[4] = u32::MAX as u64;
    d[8] = 1;
    d[27] = 1;
    d[24 + 88] = u32::MAX as u64;
    d[118] = 1;
    d[119] = 10;
    d
}
#[cfg(test)]
mod tests {
    use super::*;
    use p3_air::check_all_constraints;
    #[test]
    fn statement() {
        let mut d = sample();
        let (mut t, mut p) = witness(&d);
        let valid = |t: &RowMajorMatrix<F>, p: &[F]| {
            check_all_constraints(&Pool(2), t, p, Some(1))
                .failures
                .is_empty()
        };
        assert!(
            valid(&t, &p),
            "{:?}",
            check_all_constraints(&Pool(2), &t, &p, Some(8)).failures
        );
        for i in (0..7).chain(16..41) {
            p[i] += F::ONE;
            assert!(!valid(&t, &p), "pv {i}");
            p[i] -= F::ONE;
        }
        for (r, c) in [
            (2, 8),
            (31, 4),
            (32, 7),
            (96, 4),
            (127, MEM),
            (128 + 31, DIR),
            (160, 4),
            (800, POS),
            (800, 7),
            (90, PK),
            (32, SK),
            (1144, PAD),
            (970, BAL),
            (2047, PK),
            (2047, MEM),
            (100, BIT),
            (100, Q),
            (1024 + 930, BIT),
            (1024 + 930, Q),
        ] {
            t.values[r * WIDTH + c] += F::ONE;
            assert!(!valid(&t, &p), "row {r}");
            t.values[r * WIDTH + c] -= F::ONE;
        }
        for (i, bad) in [(8, 2), (25, 1 << 20), (112, BASE - 2), (118, 2), (118, 0)] {
            let mut changed = d;
            changed[i] = bad;
            let (t, p) = witness(&changed);
            assert!(!valid(&t, &p), "witness {i}");
        }
        // 换密钥、输入随机数、路径或位置，保持原来的根。
        for i in [0, 25, 29, 32, 111] {
            let mut changed = d;
            changed[i] += 1;
            let (t, mut q) = witness(&changed);
            q[16..20].copy_from_slice(&p[16..20]);
            assert!(!valid(&t, &q), "membership {i}");
        }
        d[120] = 1;
        d[112] = 0;
        d[113] = 1;
        let (t, p) = witness(&d);
        assert!(!valid(&t, &p));
        d[120] = 0;
        d[112] = u32::MAX as u64;
        d[113] = 0;
        d[26] = 1 << 32;
        d[27] = 0;
        let (t, p) = witness(&d);
        assert!(!valid(&t, &p));
    }
}
