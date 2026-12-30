mod air;
#[cfg(not(target_arch = "wasm32"))]
mod bounds;
#[cfg(not(target_arch = "wasm32"))]
mod export;
mod protocol;
use air::{Pool, witness};
use p3_uni_stark::prove;
use protocol::*;

#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;
    use std::cell::RefCell;
    unsafe extern "C" {
        fn stage(n: u32);
    }
    thread_local! {
        static IN:RefCell<[u64;air::WORDS+4]>=const{RefCell::new([0;air::WORDS+4])};
        static OUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn input() -> *mut u64 {
        IN.with(|s| s.borrow_mut().as_mut_ptr())
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn output() -> *const u8 {
        OUT.with(|s| s.borrow().as_ptr())
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn run() -> usize {
        let (c, trace, mut pv) = IN.with(|s| {
            let mut d = s.borrow_mut();
            let seed = std::array::from_fn(|i| d[i / 8].to_le_bytes()[i % 8]);
            let (c, _) = config(seed);
            let (trace, pv) = witness(&d[4..]);
            d.fill(0);
            (c, trace, pv)
        });
        unsafe {
            stage(1);
        }
        let mut p = prove(&c, &Pool(2), trace, &pv).unwrap();
        unsafe {
            stage(2);
        }
        if !check(&c, 2, &p, &pv) {
            return 0;
        }
        let w = Wire::process(&mut p, &mut pv, None);
        let len = w.bytes.len();
        OUT.with(|o| o.replace(w.bytes));
        len
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub fn run() {
    let (c, fri) = config([17; 32]);
    let (trace, mut pv) = witness(&air::sample());
    let mut p = prove(&c, &Pool(2), trace, &pv).unwrap();
    assert!(check(&c, 2, &p, &pv));
    let w = Wire::process(&mut p, &mut pv, None);
    // Public deterministic fixture only. Browser witnesses never pass through this path.
    std::fs::write(".tmp/wire.bin", &w.bytes).unwrap();
    let round_trip = Wire::process(&mut p, &mut pv, Some(&w.bytes));
    assert_eq!(round_trip.bytes, w.bytes);
    assert!(check(&c, 2, &p, &pv));
    let mut meta = params(2, &p, &fri);
    meta["sections"] = serde_json::json!(w.sections);
    meta["air"] = export::export(2);
    std::fs::write(".tmp/params.json", serde_json::to_vec(&meta).unwrap()).unwrap();
}
