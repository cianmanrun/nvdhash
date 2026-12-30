use p3_uni_stark::{ProvenSecurity, StarkSecurityParams};
use serde_json::json;

// 剪枝路径按最分散的查询计算，避免把平均压缩率当成硬上限。
fn path(h: usize, q: usize) -> usize {
    2 + (1..h).map(|i| q.min(1 << i)).sum::<usize>() - q
}
fn bytes(p: &StarkSecurityParams, d: usize) -> usize {
    let q = p.fri_num_queries;
    let mut h = 12 + p.fri_log_blowup;
    let mut size = 96
        + 8 * d * (p.num_batched_functions + 64)
        + 8
        + 8 * q * (46 + 9 * (d + 8))
        + 96 * path(h, q);
    let mut left = 6;
    while left > 0 {
        let k = left.min(p.fri_max_log_arity);
        h -= k;
        left -= k;
        size += 32 + 8 * q * (d * ((1 << k) - 1) + 4) + 32 * path(h, q);
    }
    1316 + size.next_multiple_of(32)
}
pub fn scan(base: &StarkSecurityParams) {
    let mut rows = Vec::new();
    let mut p = base.clone();
    for d in 2..=3 {
        p.num_modulus_bits = 64 * d - 1;
        p.num_batched_functions = 84 + 9 * (d + 4);
        for b in 4..=6 {
            p.fri_log_blowup = b;
            for k in 1..=6 {
                p.fri_max_log_arity = k;
                for pow in 14..=22 {
                    p.fri_query_proof_of_work_bits = pow;
                    let mut best = (0, 0, 0);
                    for q in 1..=128 {
                        p.fri_num_queries = q;
                        let calldata = bytes(&p, d);
                        if calldata > 118000 {
                            break;
                        }
                        let score = ProvenSecurity::compute_from_proof(12, &p).security_bits();
                        if score > best.0 {
                            best = (score, q, calldata);
                        }
                    }
                    let (bits, queries, bytes) = best;
                    rows.push(json!({"degree":d,"blowup":1<<b,"arity":1<<k,"pow":pow,
                        "bits":bits,"queries":queries,"bytes":bytes}));
                }
            }
        }
    }
    let active = rows
        .iter_mut()
        .find(|r| {
            r["degree"] == 3
                && r["blowup"] == 1usize << base.fri_log_blowup
                && r["arity"] == 1usize << base.fri_max_log_arity
                && r["queries"] == base.fri_num_queries
                && r["pow"] == base.fri_query_proof_of_work_bits
        })
        .expect("active FRI configuration missing from bounds");
    active["active"] = json!(true);
    active["batched"] = json!(base.num_batched_functions);
    assert_eq!(active["bytes"], bytes(base, 3));
    assert_eq!(
        active["bits"],
        ProvenSecurity::compute_from_proof(12, base).security_bits()
    );
    std::fs::write("参数.json", serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
}
