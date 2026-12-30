use super::air::Pool;
use p3_challenger::{HashChallenger, SerializingChallenger64};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::{BasedVectorSpace, PrimeField64, extension::CubicTrinomialExtensionField};
use p3_fri::{FriParameters, HidingFriPcs};
use p3_keccak::Keccak256Hash as K;
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher, MerkleCap, SerializingHasher};
use p3_uni_stark::{Proof, StarkConfig};
use rand::SeedableRng;
use rand_chacha::ChaCha20Rng as R;
#[cfg(not(target_arch = "wasm32"))]
use serde_json::{Value, json};

pub type F = p3_goldilocks::Goldilocks;
type E = CubicTrinomialExtensionField<F>;
type Mm = MerkleTreeHidingMmcs<
    F,
    u8,
    SerializingHasher<K>,
    CompressionFunctionFromHasher<K, 2, 32>,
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

const LOG_B: usize = 5;
const QUERIES: usize = 35;
const POW: usize = 17;
const LOG_END: usize = 6;
const MASK: usize = 4;

pub fn config(seed: [u8; 32]) -> (Config, FriParameters<Em>) {
    let mut rng = R::from_seed(seed);
    let mm = Mm::new(
        SerializingHasher::new(K),
        CompressionFunctionFromHasher::new(K),
        0,
        R::from_rng(&mut rng),
    );
    let fri = FriParameters {
        log_blowup: LOG_B,
        log_final_poly_len: LOG_END,
        max_log_arity: 3,
        num_queries: QUERIES,
        batch_proof_of_work_bits: 0,
        commit_proof_of_work_bits: 0,
        query_proof_of_work_bits: POW,
        mmcs: Em::new(mm.clone()),
    };
    let pcs = Pcs::new(Default::default(), mm, fri.clone(), MASK, rng);
    (Config::new(pcs, Ch::from_hasher(Vec::new(), K)), fri)
}
pub fn valid_public(n: usize, pv: &[F]) -> bool {
    n == 2
        && pv.len() == 41
        && pv[..4].iter().all(|x| x.as_canonical_u64() < (1 << 40))
        && pv[4..16]
            .iter()
            .chain(&pv[40..])
            .all(|x| x.as_canonical_u64() <= u32::MAX as u64)
        && pv[20..24] != pv[24..28]
}
pub fn check(c: &Config, n: usize, p: &Pf, pv: &[F]) -> bool {
    valid_public(n, pv)
        && p.degree_bits == 11 + n.ilog2() as usize
        && p3_uni_stark::verify(c, &Pool(n), p, pv).is_ok()
}

// 域分隔符由协议形状决定，不能随证明提供。
#[cfg(not(target_arch = "wasm32"))]
pub fn params(n: usize, p: &Pf, fri: &FriParameters<Em>) -> Value {
    use p3_challenger::CanObserve;
    use p3_field::{PrimeCharacteristicRing, TwoAdicField, coset::TwoAdicMultiplicativeCoset};
    use p3_fri::{FriShape, PcsShape};
    use p3_uni_stark::{AirLayout, OpeningShape, StarkSecurityParams, StarkShape};
    #[derive(Default)]
    struct Seed(Vec<u8>);
    impl CanObserve<F> for Seed {
        fn observe(&mut self, x: F) {
            self.0.extend(x.as_canonical_u64().to_le_bytes())
        }
    }
    let air = Pool(n);
    let log = p.degree_bits;
    let k = p.opened_values.quotient_chunks.len();
    let w = p.opened_values.trace_local.len();
    let security = StarkSecurityParams::from_air::<F, E, _>(
        fri.security_regime(),
        &air,
        AirLayout::from_air::<F>(&air),
        TwoAdicMultiplicativeCoset::new(F::ONE, log - 1).unwrap(),
        191,
        128,
        2,
        OpeningShape::hiding(MASK),
        fri.grinding_sites(),
    );
    crate::bounds::scan(&security);
    let proven = p.proven_security(&security);
    let conjectured = p.conjectured_security(&security).security_bits;
    let stark = StarkShape::new::<F, _>(&air, 0, log, log - 1, k, true, 0);
    let pcs = PcsShape {
        claimed_evaluation_counts: vec![
            vec![vec![3 + MASK]],
            vec![vec![w + MASK; 2]],
            vec![vec![3 + MASK]; k],
        ],
        batch_pow_bits: 0,
    };
    let fs = FriShape::new(fri, &[log + LOG_B], log + LOG_B);
    let seeds = [
        stark.domain_separator::<F, E>(),
        pcs.domain_separator::<F, E>(),
        fs.domain_separator::<F, E>(),
    ]
    .map(|d| {
        let mut v = Seed::default();
        d.seed(&mut v);
        v.0.iter().map(|b| format!("{b:02x}")).collect::<String>()
    });
    let g = |i| F::two_adic_generator(i).as_canonical_u64().to_string();
    json!({"n":n,"log":log,"width":w,"chunks":k,"queries":QUERIES,"pow":POW,"blowup":1<<LOG_B,"end":1<<LOG_END,
        "extension":3,"arity":8,"g8":g(3),"rounds":fs.log_arities.len(),"seeds":seeds,"g":g(log-1),"gLde":g(log+LOG_B),"gQ":g(log-1+k.ilog2() as usize),
        "security":{"proven":proven.security_bits(),"unique":proven.unique_decoding_bits,"list":proven.list_decoding_bits,
        "conjectured":conjectured,"constraints":security.num_constraints,"maxDegree":security.air_max_constraint_degree,
        "batched":security.num_batched_functions,"chunks":security.num_quotient_chunks}})
}
include!("wire.rs");
