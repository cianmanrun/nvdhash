use p3_field::PrimeField64;
use p3_goldilocks::{Goldilocks as F, default_goldilocks_poseidon2_8};
use p3_keccak::Keccak256Hash as K;
use p3_symmetric::{CryptographicHasher, Permutation};
use serde_json::Value;

fn raw(x: &Value) -> Vec<u8> {
    let s = x.as_str().unwrap().strip_prefix("0x").unwrap();
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}
fn u(x: &Value) -> u64 {
    x.as_u64().unwrap()
}
type D = [u64; 4];
fn buf(x: D) -> Vec<u8> {
    x.map(u64::to_le_bytes).concat()
}
fn perm(a: D, b: D, right: bool) -> D {
    let x: [F; 8] = std::array::from_fn(|i| F::new(if i < 4 { a[i] } else { b[i - 4] }));
    let y = default_goldilocks_poseidon2_8().permute(x);
    std::array::from_fn(|i| y[i + 4 * usize::from(right)].as_canonical_u64())
}
#[test]
fn cross_language() {
    let v: Value = serde_json::from_str(include_str!("../../client/vectors.json")).unwrap();
    let sk = std::array::from_fn(|i| u(&v["sk"][i]));
    let pk = perm(sk, [0, 0, 0, 1], false);
    let [a, b, c] = std::array::from_fn(|i| u(&v["rho"][i]));
    let part = perm(pk, [a, b, c, 2], false);
    let cap = perm(part, [0, 0, 0, 3], true);
    let leaf = |id, amount: u64, day| {
        perm(
            perm(
                [id, 0, 0, day],
                [amount & 0xffffffff, amount >> 32, 0, 4],
                false,
            ),
            cap,
            false,
        )
    };
    let l = leaf(
        u(&v["assetId"]),
        v["amount"].as_str().unwrap().parse().unwrap(),
        u(&v["unlockDay"]),
    );
    let r = leaf(1, 1000000, 0);
    for (name, d) in [
        ("pk", pk),
        ("partial", part),
        ("leaf", l),
        ("left", l),
        ("right", r),
        ("node", perm(l, r, true)),
    ] {
        assert_eq!(buf(d), raw(&v[name]), "{name}");
    }
    for (name, day, tag) in [("nf", 0, 5), ("dayNf", u(&v["day"]), 6)] {
        let key = perm(sk, [u(&v["index"]), u(&v["treeId"]), day, tag], true);
        assert_eq!(buf(perm(l, key, false)), raw(&v[name]));
    }
    let mut z = [0; 4];
    for i in 0..20 {
        assert_eq!(buf(z), raw(&v["zero"][i]));
        z = perm(z, z, true)
    }
    assert_eq!(buf(z), raw(&v["emptyRoot"]));
    for x in v["meter"].as_array().unwrap() {
        let mut h: [u8; 32] = raw(&x["x0"]).try_into().unwrap();
        for i in 0..u(&x["units"]) {
            if i + u(&x["k"]) == u(&x["units"]) {
                assert_eq!(h.as_slice(), raw(&x["preimage"]))
            }
            h = K.hash_slice(&h);
        }
        assert_eq!(h.as_slice(), raw(&x["root"]));
    }
    for name in ["trade", "exit", "meter"] {
        let x = &v["ext"][name];
        let mut msg = b"selora:1".to_vec();
        msg.extend(raw(&v["programId"]));
        msg.extend(raw(&x["orderBytes"]));
        for i in 0..3 {
            let m = &x["memos"][i];
            let digest: [u8; 32] = K.hash_slice(&if m.is_null() { vec![] } else { raw(m) });
            msg.extend(digest);
        }
        let ext: [u8; 32] = K.hash_slice(&msg);
        assert_eq!(ext.as_slice(), raw(&x["hash"]));
        for (i, a) in ext.chunks_exact(4).enumerate() {
            assert_eq!(
                u32::from_le_bytes(a.try_into().unwrap()) as u64,
                u(&x["limbs"][i])
            );
        }
    }
}
