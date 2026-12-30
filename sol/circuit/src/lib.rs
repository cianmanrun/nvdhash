mod air;
mod batch;
mod day;
mod protocol;
#[cfg(target_arch = "wasm32")]
mod tree;
#[cfg(test)]
mod vectors;
use air::Pool;
use day::Day;
use p3_uni_stark::prove;
use protocol::*;

fn generate(day: bool, seed: [u8; 32], data: &[u64]) -> Option<Vec<u8>> {
    let (c, fri) = config(seed, day);
    let (trace, mut pv) = if day {
        day::witness(data)
    } else {
        air::witness(data)
    };
    #[cfg(target_arch = "wasm32")]
    unsafe {
        browser::stage(1)
    }
    batch::capture(!day);
    let proof = if day {
        prove(&c, &Day, trace, &pv)
    } else {
        prove(&c, &Pool(2), trace, &pv)
    };
    let tops = batch::take();
    let mut p = proof.ok()?;
    #[cfg(target_arch = "wasm32")]
    unsafe {
        browser::stage(2)
    }
    if !check(&c, day, &p, &pv) {
        return None;
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        use p3_uni_stark::StarkGenericConfig;
        // 保持同一个 AIR、参数、声明和证明，只交换域前缀。
        let other = Config::new(c.pcs().clone(), challenger(!day));
        assert!(!check(&other, day, &p, &pv));
        let info = if day {
            params(&Day, &p, &fri)
        } else {
            params(&Pool(2), &p, &fri)
        };
        println!("{} {info}", if day { "day" } else { "spend" });
        std::fs::write(
            if day { "day.json" } else { "spend.json" },
            serde_json::to_string_pretty(&info).unwrap() + "\n",
        )
        .unwrap();
    }
    encode(day, &mut p, &mut pv, &fri, &tops)
}

#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;
    use std::cell::RefCell;
    unsafe extern "C" {
        pub fn stage(n: u32);
    }
    thread_local! {
        static IN:RefCell<[u64;air::WORDS+4]>=const{RefCell::new([0;air::WORDS+4])};
        pub(super) static OUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
        static LEAVES:RefCell<Vec<u64>>=const{RefCell::new(Vec::new())};
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn leaves(n: usize) -> *mut u64 {
        if n == 0 || n > 1 << 20 {
            return std::ptr::null_mut();
        }
        LEAVES.with(|s| {
            let mut v = s.borrow_mut();
            v.resize(4 * n, 0);
            v.as_mut_ptr()
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn paths(day: bool) -> bool {
        LEAVES.with(|s| IN.with(|d| tree::paths(&mut d.borrow_mut()[4..], day, &mut s.take())))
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
    pub extern "C" fn buffer(n: usize) -> *mut u8 {
        if n > MAX {
            return std::ptr::null_mut();
        }
        OUT.with(|s| {
            let mut v = s.borrow_mut();
            v.resize(n, 0);
            v.as_mut_ptr()
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn verify(day: bool) -> bool {
        OUT.with(|s| verify_bytes(day, &s.borrow()))
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn run(day: bool) -> usize {
        let out = IN
            .with(|s| {
                let mut d = s.borrow_mut();
                let seed = std::array::from_fn(|i| d[i / 8].to_le_bytes()[i % 8]);
                let n = if day { day::WORDS } else { air::WORDS };
                let out = generate(day, seed, &d[4..4 + n]);
                d.fill(0);
                out
            })
            .unwrap_or_default();
        let n = out.len();
        OUT.with(|s| s.replace(out));
        n
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub fn run() {
    for day in [false, true] {
        let d = if day {
            day::sample().to_vec()
        } else {
            air::sample().to_vec()
        };
        let mut bytes = generate(day, [17; 32], &d).unwrap();
        assert!(verify_bytes(day, &bytes));
        assert!(!verify_bytes(!day, &bytes));
        for n in [0, 8, 104, 328, 5559, bytes.len() - 1] {
            assert!(!verify_bytes(day, &bytes[..n]))
        }
        bytes.push(0);
        assert!(!verify_bytes(day, &bytes));
    }
}
