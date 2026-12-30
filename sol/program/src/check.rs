// 任务 11 的共享位图。每棵树预存第二层的四个节点。
use crate::hash;
use pinocchio::{error::ProgramError, ProgramResult};
use ProgramError::{InvalidAccountData, InvalidInstructionData};

#[cfg(not(feature = "mock-check"))]
extern crate alloc;
#[cfg(not(feature = "mock-check"))]
mod air;
#[cfg(not(feature = "mock-check"))]
mod corev;
#[cfg(not(feature = "mock-check"))]
mod field;
#[cfg(not(feature = "mock-check"))]
use field::E;
#[cfg(feature = "mock-check")]
type E = [u64; 3];
type Hash = [u8; 32];
const ALL: u64 = (1 << 35) - 1;
// 即使本机升级时保留了旧账户，正式程序也不能继续测试 Session。
const READY: u64 = if cfg!(feature = "mock-check") {
    u64::MAX
} else {
    4
};

#[repr(C)]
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
    public: [u8; 328],
}
pub const SIZE: usize = core::mem::size_of::<State>();
const _: () = assert!(SIZE == 6664);

fn layout(d: &[u8]) -> ProgramResult {
    if d.len() != SIZE || !d.as_ptr().cast::<State>().is_aligned() {
        return Err(InvalidAccountData);
    }
    Ok(())
}
fn state(d: &mut [u8]) -> Result<&mut State, ProgramError> {
    layout(d)?;
    // State 只有小端整数和定长数组，任意位模式合法。借用期内独占这段账户数据。
    Ok(unsafe { &mut *d.as_mut_ptr().cast::<State>() })
}

#[cfg(not(feature = "mock-check"))]
pub fn begin(d: &mut [u8], digest: &Hash, piece: &[u8]) -> ProgramResult {
    use corev::{A, B, REGS};
    let s = state(d)?;
    let (&part, v) = piece.split_first().ok_or(InvalidInstructionData)?;
    match part {
        0 if s.phase == 0 && v.len() == A => {
            let alpha = corev::start(s, v).ok_or(InvalidInstructionData)?;
            // 1077 个扩域寄存器约 25 KiB，不能放在 sBPF 栈上。
            let mut regs = alloc::vec![field::ZERO; REGS];
            if !air::air(s, v, alpha, regs.as_mut_slice().try_into().unwrap()) {
                return Err(InvalidInstructionData);
            }
            s.public.copy_from_slice(&v[..328]);
            s.phase = 1;
        }
        1 if s.phase == 1 && v.len() == B + 640 => {
            // seal 续算第一片的 Fiat-Shamir 摘要，承诺和 41 个公开输入都在其中。
            if !corev::seal(s, &v[..B]) || &s.digest != digest {
                return Err(InvalidInstructionData);
            }
            for j in 0..5 {
                let k = B + 128 * j;
                let pair = &v[k..k + 128];
                let left = hash(&[&pair[..64]]);
                let right = hash(&[&pair[64..]]);
                if hash(&[&left, &right]) != s.roots[j] {
                    return Err(InvalidInstructionData);
                }
                for (i, x) in pair.chunks_exact(32).enumerate() {
                    s.cap[4 * j + i].copy_from_slice(x);
                }
            }
            s.phase = READY;
        }
        _ => return Err(InvalidInstructionData),
    }
    Ok(())
}

#[cfg(feature = "mock-check")]
pub fn begin(d: &mut [u8], digest: &Hash, piece: &[u8]) -> ProgramResult {
    let s = state(d)?;
    if s.phase != 0
        || piece.len() != 329
        || piece[0] != 0
        || hash(&[b"selora:mock", &piece[1..]]) != *digest
    {
        return Err(InvalidInstructionData);
    }
    s.public.copy_from_slice(&piece[1..]);
    s.digest = *digest;
    s.bits = 0;
    s.phase = READY;
    Ok(())
}

pub fn query(d: &mut [u8], piece: &[u8]) -> ProgramResult {
    let s = state(d)?;
    let (&i, v) = piece.split_first().ok_or(InvalidInstructionData)?;
    if s.phase != READY || i >= 35 {
        return Err(InvalidInstructionData);
    }
    #[cfg(not(feature = "mock-check"))]
    let valid = corev::query(s, i as usize, v);
    #[cfg(feature = "mock-check")]
    let valid = v == hash(&[&s.digest, &[i]]);
    if !valid {
        return Err(InvalidInstructionData);
    }
    s.bits |= 1u64 << i;
    Ok(())
}

pub fn finish<'a>(d: &'a [u8], digest: &Hash) -> Result<&'a [u8], ProgramError> {
    layout(d)?;
    // 和 state 使用相同的布局检查，只读借用延续到调用方完成交易核对。
    let s = unsafe { &*d.as_ptr().cast::<State>() };
    if s.phase != READY || s.bits != ALL || &s.digest != digest {
        return Err(InvalidAccountData);
    }
    Ok(&s.public)
}
