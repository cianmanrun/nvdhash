use crate::batch::Batch;
use crate::{air::Pool, day::Day};
use p3_challenger::{HashChallenger, SerializingChallenger64};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::{
    BasedVectorSpace, PrimeCharacteristicRing, PrimeField64,
    extension::CubicTrinomialExtensionField,
};
use p3_fri::{FriParameters, HidingFriPcs};
use p3_keccak::Keccak256Hash as K;
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher, MerkleCap, SerializingHasher};
use p3_uni_stark::{Proof, StarkConfig};
use rand::SeedableRng;
use rand_chacha::ChaCha20Rng as R;

pub type F = p3_goldilocks::Goldilocks;
type E = CubicTrinomialExtensionField<F>;
type Mm = MerkleTreeHidingMmcs<
    F,
    u8,
    SerializingHasher<Batch>,
    CompressionFunctionFromHasher<Batch, 2, 32>,
    R,
    2,
    32,
    4,
>;
type Em = ExtensionMmcs<F, E, Mm>;
type Ch = SerializingChallenger64<F, HashChallenger<u8, K, 32>>;
type Pcs = HidingFriPcs<F, Radix2DitParallel<F>, Mm, Em, R>;
pub type Config = StarkConfig<Pcs, E, Ch>;
pub type Pf = Proof<Config>;
const MASK: usize = 4;
const CHUNKS: usize = 8;
pub const MAX: usize = 196608;

pub(super) fn challenger(day: bool) -> Ch {
    // 花费沿用链上核对的 Plonky3 域，额度另加不可由调用者指定的前缀。
    let prefix = if day {
        b"selora:1/day".to_vec()
    } else {
        vec![]
    };
    Ch::from_hasher(prefix, K)
}
pub fn config(seed: [u8; 32], day: bool) -> (Config, FriParameters<Em>) {
    let mut rng = R::from_seed(seed);
    let mm = Mm::new(
        SerializingHasher::new(Batch),
        CompressionFunctionFromHasher::new(Batch),
        0,
        R::from_rng(&mut rng),
    );
    let fri = FriParameters {
        log_blowup: if day { 4 } else { 5 },
        log_final_poly_len: if day { 5 } else { 6 },
        max_log_arity: 3,
        num_queries: if day { 54 } else { 35 },
        batch_proof_of_work_bits: 0,
        commit_proof_of_work_bits: 0,
        query_proof_of_work_bits: if day { 0 } else { 17 },
        mmcs: Em::new(mm.clone()),
    };
    let pcs = Pcs::new(Default::default(), mm, fri.clone(), MASK, rng);
    (Config::new(pcs, challenger(day)), fri)
}
fn valid_public(day: bool, pv: &[F]) -> bool {
    let small = |x: &F| x.as_canonical_u64() <= u32::MAX as u64;
    if day {
        pv.len() == 13 && pv[0] != F::ZERO && pv[..4].iter().all(small) && small(&pv[8])
    } else {
        pv.len() == 41
            && pv[0] != F::ZERO
            && pv[1] == F::ZERO
            && pv[2] == F::ZERO
            && pv[6] == F::ZERO
            && (pv[4] != F::ZERO || pv[5] != F::ZERO)
            && pv[7].as_canonical_u64() < 10000
            && pv[..16].iter().chain(&pv[40..]).all(small)
            && pv[20..24] != pv[24..28]
    }
}
pub fn check(c: &Config, day: bool, p: &Pf, pv: &[F]) -> bool {
    valid_public(day, pv)
        && p.degree_bits == if day { 11 } else { 12 }
        && if day {
            p3_uni_stark::verify(c, &Day, p, pv).is_ok()
        } else {
            p3_uni_stark::verify(c, &Pool(2), p, pv).is_ok()
        }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn params<A: p3_air::Air<p3_uni_stark::SymbolicAirBuilder<F, E>>>(
    air: &A,
    p: &Pf,
    fri: &FriParameters<Em>,
) -> serde_json::Value {
    use p3_field::coset::TwoAdicMultiplicativeCoset;
    use p3_uni_stark::{AirLayout, OpeningShape, StarkSecurityParams};
    let log = p.degree_bits;
    let spec = StarkSecurityParams::from_air::<F, E, _>(
        fri.security_regime(),
        air,
        AirLayout::from_air::<F>(air),
        TwoAdicMultiplicativeCoset::new(F::ONE, log - 1).unwrap(),
        191,
        128,
        2,
        OpeningShape::hiding(MASK),
        fri.grinding_sites(),
    );
    let bound = p.proven_security(&spec);
    assert!(bound.security_bits() >= 100);
    serde_json::json!({"rows":1<<(log-1),"width":air.width(),"chunks":p.opened_values.quotient_chunks.len(),
        "queries":fri.num_queries,"pow":fri.query_proof_of_work_bits,"blowup":1<<fri.log_blowup,"arity":8,"end":1<<fri.log_final_poly_len,
        "proven":bound.security_bits(),"unique":bound.unique_decoding_bits,"list":bound.list_decoding_bits,
        "constraints":spec.num_constraints,"maxDegree":spec.air_max_constraint_degree,"batched":spec.num_batched_functions})
}
include!("wire.rs");
