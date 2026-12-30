#![allow(dead_code, unexpected_cfgs)]
use p3_keccak::Keccak256Hash;
use p3_symmetric::CryptographicHasher;
use std::io::Read;
type Hash = [u8; 32];
fn hash(data: &[&[u8]]) -> Hash {
    Keccak256Hash.hash_iter_slices(data.iter().copied())
}
fn top(v: &[u8]) -> Hash {
    hash(&[&hash(&[&v[..64]]), &hash(&[&v[64..]])])
}

#[path = "../../../../试验/Solana验证明/program/air.rs"]
mod air;
#[path = "../../../../试验/Solana验证明/program/core.rs"]
mod corev;
#[path = "../../../../试验/Solana验证明/program/field.rs"]
mod field;

// 本机只调用核对内核，无账户和运行时依赖。
mod program {
    use super::{Hash, hash};
    use field::E;
    mod corev {
        include!("../../../program/src/check/corev.rs");
    }
    mod field {
        include!("../../../program/src/check/field.rs");
    }
    mod air {
        include!("../../../program/src/check/air.rs");
    }
    struct State {
        phase: u64,
        bits: u64,
        digest: Hash,
        roots: [Hash; 5],
        z: E,
        batch: E,
        beta: [E; 2],
        index: [u64; 35],
        d: [E; 2],
        w: [E; 147],
        coeff: [E; 64],
        cap: [Hash; 20],
    }
    pub fn check(a: &[u8], b: &[u8], q: &[u8], digest: &[u8]) {
        assert_eq!((a[0], b[0]), (0, 1));
        let mut s: State = unsafe { std::mem::zeroed() };
        let alpha = corev::start(&mut s, &a[1..]).unwrap();
        assert!(air::air(
            &s,
            &a[1..],
            alpha,
            &mut [field::ZERO; corev::REGS]
        ));
        assert!(corev::seal(&mut s, &b[1..1 + corev::B]));
        assert_eq!(digest, s.digest);
        for (i, cap) in b[1 + corev::B..].chunks_exact(128).enumerate() {
            assert_eq!(super::top(cap), s.roots[i]);
            for (j, node) in cap.chunks_exact(32).enumerate() {
                s.cap[4 * i + j].copy_from_slice(node)
            }
        }
        for (i, row) in q.chunks_exact(3673).enumerate() {
            assert_eq!(row[0] as usize, i);
            assert!(corev::query(&s, i, &row[1..]));
            s.bits |= 1 << i
        }
        assert_eq!(s.bits, super::corev::ALL);
    }
}
fn main() {
    let mut buf = Vec::new();
    std::io::stdin().read_to_end(&mut buf).unwrap();
    let (digest, all) = buf.split_at(32);
    const SIZE: usize = 2825 + 3377 + 35 * 3673;
    assert_eq!(all.len(), 2 * SIZE);
    let (v, w) = all.split_at(SIZE);
    let (a, t) = v.split_at(2825);
    let (b, q) = t.split_at(3377);
    assert_eq!((a[2824], b[3376]), (100, 101));
    let mut s: corev::State = unsafe { std::mem::zeroed() };
    let alpha = corev::start(&mut s, &a[..corev::A]).unwrap();
    assert!(air::air(
        &s,
        &a[..corev::A],
        alpha,
        &mut [field::ZERO; corev::REGS]
    ));
    assert!(corev::seal(&mut s, &b[..corev::B]));
    assert_eq!(digest, s.digest);
    let cap: Vec<Hash> = b[corev::B..3376]
        .chunks_exact(32)
        .map(|c| c.try_into().unwrap())
        .collect();
    for i in 0..5 {
        assert_eq!(top(&cap[4 * i..4 * i + 4].concat()), s.roots[i])
    }
    s.phase = 4;
    for (i, row) in q.chunks_exact(3673).enumerate() {
        assert_eq!(row[3672] as usize, i);
        assert!(corev::query(&s, &cap, i, &row[..3672]));
        let mut bad = row[..3672].to_vec();
        bad[i * 101] ^= 1;
        assert!(!corev::query(&s, &cap, i, &bad));
    }
    program::check(&w[..2825], &w[2825..6202], &w[6202..], digest);
}
