use crate::batch::Tops;
use p3_air::BaseAir;
use p3_challenger::{CanObserve, CanSample};
use p3_fri::{
    BatchMultiOpening, CommitPhaseMultiStep, FriProof, FriShape, PcsShape, VerifierTranscript,
};
use p3_merkle_tree::PrunedMerklePaths;
use p3_symmetric::CryptographicHasher;
use p3_uni_stark::{Commitments, OpenedValues, StarkShape};

fn missing(keys: &[usize], height: usize) -> Option<usize> {
    let side = keys[0] >> (height - 1);
    keys.iter()
        .all(|k| k >> (height - 1) == side)
        .then_some(1 - side)
}

// 证明没有长度字段。由固定形状和重放得到的下标计算五段多路径的长度。
fn sizes(
    day: bool,
    p: &Pf,
    pv: &[F],
    fri: &FriParameters<Em>,
) -> Option<([usize; 5], Option<usize>)> {
    let log = p.degree_bits;
    let shape = if day {
        StarkShape::new::<F, _>(&Day, 0, log, log - 1, CHUNKS, true, 0)
    } else {
        StarkShape::new::<F, _>(&Pool(2), 0, log, log - 1, CHUNKS, true, 0)
    };
    let (m, f) = &p.opening_proof;
    let o = &p.opened_values;
    let c = &p.commitments;
    let mut ch = challenger(day);
    shape.domain_separator::<F, E>().seed(&mut ch);
    ch.observe(&c.trace);
    ch.observe_slice(pv);
    let _: E = ch.sample();
    ch.observe(&c.quotient_chunks);
    ch.observe(c.random.as_ref()?);
    let _: E = ch.sample();
    let pcs = PcsShape {
        claimed_evaluation_counts: vec![
            vec![vec![3 + MASK]],
            vec![vec![o.trace_local.len() + MASK; 2]],
            vec![vec![3 + MASK]; CHUNKS],
        ],
        batch_pow_bits: 0,
    };
    pcs.domain_separator::<F, E>().seed(&mut ch);
    let mut see = |v: &[E]| {
        for x in v {
            ch.observe_slice(<E as BasedVectorSpace<F>>::as_basis_coefficients_slice(x))
        }
    };
    see(o.random.as_ref()?);
    see(&m[0][0][0]);
    see(&o.trace_local);
    see(&m[1][0][0]);
    see(o.trace_next.as_ref()?);
    see(&m[1][0][1]);
    for (i, q) in o.quotient_chunks.iter().enumerate() {
        see(q);
        see(&m[2][i][0])
    }
    let _: E = ch.sample();
    let h = log + fri.log_blowup;
    let mut t = VerifierTranscript::<_, F, E>::new(&mut ch, FriShape::new(fri, &[h], h));
    t.commit_rounds(&f.commit_phase_commits, &f.commit_pow_witnesses)
        .ok()?;
    let mut keys = t
        .query_phase(&f.final_poly, Some(f.query_pow_witness))
        .ok()?;
    t.finish();
    let side = if day { None } else { missing(&keys, h) };
    keys.sort_unstable();
    keys.dedup();
    let mut need = vec![0; h + 1];
    for n in need.iter_mut().take(h) {
        let prev = keys.len();
        for k in &mut keys {
            *k >>= 1
        }
        keys.dedup();
        *n = 2 * keys.len() - prev;
    }
    let count = |i: usize| need[i..].iter().sum();
    Some(([count(0), count(0), count(0), count(3), count(6)], side))
}
fn blank(day: bool, fri: &FriParameters<Em>) -> Pf {
    let cap = || MerkleCap::new(vec![[0; 32]]);
    let w = if day { Day.width() } else { Pool(2).width() };
    let n = fri.num_queries;
    let salts = |k| {
        (
            vec![vec![vec![F::ZERO; MASK]; k]; n],
            PrunedMerklePaths {
                sibling_hashes: vec![],
            },
        )
    };
    let batch = |k: usize, d: usize| BatchMultiOpening {
        opened_values: vec![vec![vec![F::ZERO; d + MASK]; k]; n],
        opening_proof: salts(k),
    };
    let step = || CommitPhaseMultiStep {
        sibling_values: vec![vec![E::ZERO; 7]; n],
        opening_proof: salts(1),
    };
    let mask = vec![E::ZERO; MASK];
    Pf {
        commitments: Commitments {
            trace: cap(),
            quotient_chunks: cap(),
            random: Some(cap()),
        },
        opened_values: OpenedValues {
            trace_local: vec![E::ZERO; w],
            trace_next: Some(vec![E::ZERO; w]),
            preprocessed: None,
            quotient_chunks: vec![vec![E::ZERO; 3]; CHUNKS],
            random: Some(vec![E::ZERO; 3]),
        },
        opening_proof: (
            vec![
                vec![vec![mask.clone()]],
                vec![vec![mask.clone(); 2]],
                vec![vec![mask]; CHUNKS],
            ],
            FriProof {
                batch_pow_witness: F::ZERO,
                commit_phase_commits: vec![cap(), cap()],
                commit_pow_witnesses: vec![F::ZERO; 2],
                input_openings: vec![batch(1, 3), batch(1, w), batch(CHUNKS, 3)],
                commit_phase_openings: vec![step(), step()],
                final_poly: vec![E::ZERO; 1 << fri.log_final_poly_len],
                query_pow_witness: F::ZERO,
            },
        ),
        degree_bits: if day { 11 } else { 12 },
        ood_pow_witness: F::ZERO,
    }
}
struct Wire<'a> {
    read: Option<&'a [u8]>,
    out: Vec<u8>,
}
impl Wire<'_> {
    fn raw<const N: usize>(&mut self, b: &mut [u8; N]) -> Option<()> {
        if let Some(r) = self.read {
            let (x, y) = r.split_at_checked(N)?;
            b.copy_from_slice(x);
            self.read = Some(y);
        } else {
            self.out.extend_from_slice(b)
        }
        Some(())
    }
    fn fs(&mut self, v: &mut [F]) -> Option<()> {
        for x in v {
            let mut b = x.as_canonical_u64().to_le_bytes();
            self.raw(&mut b)?;
            let t = u64::from_le_bytes(b);
            if t >= F::ORDER_U64 {
                return None;
            }
            *x = F::new(t);
        }
        Some(())
    }
    fn es(&mut self, v: &mut [E]) -> Option<()> {
        for x in v {
            let mut a: [F; 3] = x.as_basis_coefficients_slice().try_into().ok()?;
            self.fs(&mut a)?;
            *x = E::from(a);
        }
        Some(())
    }
    fn cap(&mut self, c: &mut MerkleCap<F, [u8; 32]>) -> Option<()> {
        let mut d = c.roots()[0];
        self.raw(&mut d)?;
        *c = MerkleCap::new(vec![d]);
        Some(())
    }
    fn path(&mut self, v: &mut Vec<[u8; 32]>, n: usize) -> Option<()> {
        if self.read.is_some() {
            v.resize(n, [0; 32])
        }
        for h in v {
            self.raw(h)?
        }
        Some(())
    }
    fn extra(&mut self, side: usize, top: Option<&[u8; 128]>, parent: &[u8; 32]) -> Option<()> {
        let mut pair = [0u8; 64];
        if self.read.is_none() {
            pair.copy_from_slice(&top?[64 * side..64 * side + 64]);
        }
        self.raw(&mut pair)?;
        let h: [u8; 32] = K.hash_slice(&pair);
        (h == *parent).then_some(())
    }
    fn walk(
        &mut self,
        day: bool,
        p: &mut Pf,
        pv: &mut [F],
        fri: &FriParameters<Em>,
        tops: &[([u8; 32], [u8; 128])],
    ) -> Option<()> {
        self.fs(pv)?;
        if !valid_public(day, pv) {
            return None;
        }
        let c = &mut p.commitments;
        self.cap(&mut c.trace)?;
        self.cap(&mut c.quotient_chunks)?;
        self.cap(c.random.as_mut()?)?;
        let o = &mut p.opened_values;
        let (m, f) = &mut p.opening_proof;
        self.es(o.random.as_mut()?)?;
        self.es(&mut m[0][0][0])?;
        self.es(&mut o.trace_local)?;
        self.es(&mut m[1][0][0])?;
        self.es(o.trace_next.as_mut()?)?;
        self.es(&mut m[1][0][1])?;
        for (q, m) in o.quotient_chunks.iter_mut().zip(&mut m[2]) {
            self.es(q)?;
            self.es(&mut m[0])?;
        }
        for c in &mut f.commit_phase_commits {
            self.cap(c)?
        }
        self.es(&mut f.final_poly)?;
        if !day {
            self.fs(std::slice::from_mut(&mut f.query_pow_witness))?
        }
        let (n, side) = sizes(day, p, pv, fri)?;
        let f = &mut p.opening_proof.1;
        for (j, a) in f.input_openings.iter_mut().enumerate() {
            let (salt, path) = &mut a.opening_proof;
            for (rows, salts) in a.opened_values.iter_mut().zip(salt) {
                for (r, s) in rows.iter_mut().zip(salts) {
                    self.fs(r)?;
                    self.fs(s)?
                }
            }
            self.path(&mut path.sibling_hashes, n[j])?;
        }
        for (j, a) in f.commit_phase_openings.iter_mut().enumerate() {
            let (salt, path) = &mut a.opening_proof;
            for (r, s) in a.sibling_values.iter_mut().zip(salt) {
                self.es(r)?;
                self.fs(&mut s[0])?;
            }
            self.path(&mut path.sibling_hashes, n[3 + j])?;
        }
        if !day {
            let c = &p.commitments;
            let roots = [
                c.random.as_ref()?,
                &c.trace,
                &c.quotient_chunks,
                &f.commit_phase_commits[0],
                &f.commit_phase_commits[1],
            ];
            for (j, root) in roots.iter().enumerate() {
                let top = tops
                    .iter()
                    .find(|(h, _)| *h == root.roots()[0])
                    .map(|x| &x.1);
                if self.read.is_none() && top.is_none() {
                    return None;
                }
                if let Some(k) = side {
                    let path = if j < 3 {
                        &f.input_openings[j].opening_proof.1
                    } else {
                        &f.commit_phase_openings[j - 3].opening_proof.1
                    };
                    self.extra(k, top, path.sibling_hashes.last()?)?;
                }
            }
        }
        self.read.is_none_or(|r| r.is_empty()).then_some(())
    }
}
pub fn encode(
    day: bool,
    p: &mut Pf,
    pv: &mut [F],
    fri: &FriParameters<Em>,
    tops: &Tops,
) -> Option<Vec<u8>> {
    let mut wire = Wire {
        read: None,
        out: vec![],
    };
    wire.walk(day, p, pv, fri, tops)?;
    Some(wire.out)
}
pub fn verify_bytes(day: bool, b: &[u8]) -> bool {
    if b.len() > MAX || b.len() < 59000 {
        return false;
    }
    let (c, fri) = config([0; 32], day);
    let mut wire = Wire {
        read: Some(b),
        out: vec![],
    };
    let mut p = blank(day, &fri);
    let mut pv = vec![F::ZERO; if day { 13 } else { 41 }];
    wire.walk(day, &mut p, &mut pv, &fri, &[]).is_some() && check(&c, day, &p, &pv)
}

#[test]
fn single_side() {
    let top = std::array::from_fn::<_, 128, _>(|i| i as u8);
    for side in [0, 1] {
        let mut idx = std::array::from_fn::<_, 35, _>(|i| (side << 16) + i * 53);
        let k = missing(&idx, 17).unwrap();
        assert_eq!(k, 1 - side);
        let pair = &top[k * 64..k * 64 + 64];
        let parent = K.hash_slice(pair);
        let mut w = Wire {
            read: None,
            out: vec![],
        };
        w.extra(k, Some(&top), &parent).unwrap();
        assert_eq!(w.out, pair);
        for n in [63, 64] {
            let mut r = Wire {
                read: Some(&pair[..n]),
                out: vec![],
            };
            assert_eq!(r.extra(k, None, &parent).is_some(), n == 64);
        }
        w.out[0] ^= 1;
        assert!(
            Wire {
                read: Some(&w.out),
                out: vec![]
            }
            .extra(k, None, &parent)
            .is_none()
        );
        idx[0] = k << 16;
        assert_eq!(missing(&idx, 17), None);
    }
}
