use super::protocol::F;
use p3_field::PrimeField64;
use p3_goldilocks::default_goldilocks_poseidon2_8;
use p3_symmetric::Permutation;

// 同树两张输入只折叠一次。叶子已由 JS 按小端放进独立的 u64 缓冲。
pub fn paths(data: &mut [u64], day: bool, v: &mut [u64]) -> bool {
    if v.is_empty()
        || !v.len().is_multiple_of(4)
        || v.len() > 4 << 20
        || v.iter().any(|&x| x >= F::ORDER_U64)
    {
        return false;
    }
    let p = default_goldilocks_poseidon2_8();
    let node = |l: &[u64], r: &[u64]| {
        let y = p.permute(std::array::from_fn(|i| {
            F::new(if i < 4 { l[i] } else { r[i - 4] })
        }));
        std::array::from_fn::<_, 4, _>(|i| y[i + 4].as_canonical_u64())
    };
    let mut n = v.len() / 4;
    let mut z = [0; 4];
    let offsets: &[usize] = if day {
        &[8]
    } else if data[118] == 1 {
        &[25]
    } else {
        &[25, 119]
    };
    for level in 0..20 {
        for &off in offsets {
            let k = (data[off] as usize) >> level;
            if k >= n {
                return false;
            }
            let i = 4 * (k ^ 1);
            let at = off + if day { 8 } else { 7 } + 4 * level;
            data[at..at + 4].copy_from_slice(if i < 4 * n { &v[i..i + 4] } else { &z });
        }
        for i in (0..n * 4).step_by(8) {
            let h = node(
                &v[i..i + 4],
                if i + 4 < 4 * n { &v[i + 4..i + 8] } else { &z },
            );
            v[i / 2..i / 2 + 4].copy_from_slice(&h);
        }
        z = node(&z, &z);
        n = n.div_ceil(2);
    }
    true
}
