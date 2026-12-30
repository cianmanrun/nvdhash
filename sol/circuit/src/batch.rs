use p3_keccak::Keccak256Hash as K;
use p3_symmetric::CryptographicHasher;
use std::cell::RefCell;

// 剪枝可能只留下另一半树的父节点。在二叉树从 4 个节点缩到 2 个前保留原文。
pub type Tops = Vec<([u8; 32], [u8; 128])>;
thread_local! {
    static CAPS:RefCell<Option<Tops>>=const{RefCell::new(None)};
}
pub fn capture(on: bool) {
    CAPS.with(|c| c.replace(on.then(Vec::new)));
}
pub fn take() -> Tops {
    CAPS.with(|c| c.take().unwrap_or_default())
}

#[derive(Clone, Copy)]
pub struct Batch;
#[cfg(target_arch = "wasm32")]
unsafe extern "C" {
    fn start(ptr: *const u8, n: usize, count: usize) -> bool;
    fn finish(ptr: *mut u8, n: usize) -> bool;
}
impl CryptographicHasher<u8, [u8; 32]> for Batch {
    // Plonky3 以 LANES 为分组下限，一次交给辅助线程半组，减少同步次数。
    const LANES: usize = 512;
    fn hash_iter<I: IntoIterator<Item = u8>>(&self, input: I) -> [u8; 32] {
        K.hash_iter(input)
    }
    fn hash_many(&self, input: &[u8], out: &mut [[u8; 32]]) {
        if input.len() == 128 && out.len() == 2 {
            K.hash_many(input, out);
            CAPS.with(|c| {
                if let Some(v) = c.borrow_mut().as_mut() {
                    v.push((K.hash_slice(out.as_flattened()), input.try_into().unwrap()))
                }
            });
            return;
        }
        #[cfg(target_arch = "wasm32")]
        if out.len() >= 256 {
            let n = out.len() / 2;
            let (a, b) = input.split_at(n * (input.len() / out.len()));
            if unsafe { start(a.as_ptr(), a.len(), n) } {
                let (first, last) = out.split_at_mut(n);
                K.hash_many(b, last);
                if !unsafe { finish(first.as_mut_ptr().cast(), 32 * n) } {
                    K.hash_many(a, first)
                }
                return;
            }
        }
        K.hash_many(input, out)
    }
}
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn hashes(n: usize, count: usize) -> bool {
    super::browser::OUT.with(|s| {
        let mut v = s.borrow_mut();
        if count == 0
            || count > 4096
            || n > v.len()
            || v.len() - n != 32 * count
            || !n.is_multiple_of(count)
        {
            return false;
        }
        let (a, b) = v.split_at_mut(n);
        K.hash_many(a, b.as_chunks_mut::<32>().0);
        true
    })
}
