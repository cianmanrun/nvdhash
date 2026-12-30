use super::*;
use sha2::{Digest, Sha384};

// 本地版本清单，与提交者携带的 policy 分开。
pub const COMPOSE: Hash = hex(b"b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973");
pub const APP: [u8; 20] = hex(b"ad9280fe239c32709cc851b1745642615d0265f9");
pub const BOOT: Hash = hex(b"fd12c1e547a3572c6f2321fb328582cac4b7ca11855204df42f60ea437b60437");

pub fn same_signature(raw: &[u8], low: &[u8]) -> bool {
    if raw == low {
        return true;
    }
    if raw[..32] != low[..32] {
        return false;
    }
    // Intel 可能给 high-S。只允许保持原 S 或切换到同一签名的低 S 表示。
    const N: Hash = hex(b"ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
    let mut carry = 0u16;
    for i in (0..32).rev() {
        let sum = raw[32 + i] as u16 + low[32 + i] as u16 + carry;
        if sum as u8 != N[i] {
            return false;
        }
        carry = sum >> 8;
    }
    carry == 0
}
fn u32at(q: &[u8], p: usize) -> usize {
    u32::from_le_bytes(q[p..p + 4].try_into().unwrap()) as usize
}
#[inline(never)]
pub fn qe(id: &Address, ix: &A, q: &[u8], s: &[u8]) -> ProgramResult {
    let end = u32at(q, 632) + 636;
    let off = 1220 + u16at(q, 1218);
    need(
        q[..8] == [4, 0, 2, 0, 129, 0, 0, 0]
            && q[12..28] == hex::<16>(b"939a7233f79c4ca9940a0db3957f0607")
            && (end == q.len() || end + 70 == q.len() && q[end..] == [0; 70])
            && u16at(q, 764) == 6
            && u32at(q, 766) + 770 == end
            && off + 6 < end
            && u16at(q, off) == 5
            && off + 6 + u32at(q, off + 2) == end,
        30,
    )?;
    let qe = &q[770..1154];
    need(q[168] & 1 == 0 && qe[48] & 2 == 0, 31)?;
    need(sha(&[&q[off + 6..end]]) == s[43..75] && sha(&[&q[48..168], &qe[..320]]) == s[75..107], 32)?;
    need(sha(&[&q[700..764], &q[1220..off]]) == qe[320..352] && qe[352..] == [0; 32], 34)?;
    let list = Instructions::try_from(ix)?;
    require_r1(id, &list, &list.get_instruction_relative(-1)?, &s[10..43], qe, Some(&q[1154..1218]))
}
#[inline(never)]
pub fn quote(id: &Address, ix: &A, q: &[u8], d: &[u8]) -> ProgramResult {
    let mut ak = [0; 33];
    ak[0] = 2 + (q[763] & 1);
    ak[1..].copy_from_slice(&q[700..732]);
    let list = Instructions::try_from(ix)?;
    require_r1(id, &list, &list.get_instruction_relative(-1)?, &ak, &q[..632], Some(&q[636..700]))?;
    need(
        q[184..232] != [0; 48]
            && sha(&[&q[184..520]]) == BOOT
            && (q[232] != 1 || q[233..265] == COMPOSE && q[265..280] == [0; 15]),
        35,
    )?;
    let mut input = [0; 121];
    input[..25].copy_from_slice(b"selora/machine/attest/v1\0");
    input[25..].copy_from_slice(d);
    let parts = [input.as_slice()];
    let mut binding = [0; 64];
    meter();
    unsafe {
        sol_sha512(parts.as_ptr().cast(), 1, binding.as_mut_ptr());
    }
    meter();
    need(binding == q[568..632], 36)
}
#[inline(never)]
pub fn events(h: &mut [u8], mut d: &[u8]) -> ProgramResult {
    meter();
    while !d.is_empty() {
        need(d.len() >= 3, 42)?;
        let p = 3 + d[0] as usize;
        let end = p + u16at(d, 1);
        need(p > 3 && end <= d.len(), 42)?;
        let (name, payload) = (&d[3..p], &d[p..end]);
        // 线格式固定为 dstack V1、IMR3、0x08000001。只认 CPU 栈。
        need(
            name.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_')
                && name != b"gpu-attestation",
            42,
        )?;
        let flag = match name {
            b"app-id" => {
                need(payload.len() == 20, 42)?;
                h[180..200].copy_from_slice(payload);
                1
            }
            b"compose-hash" => {
                need(payload.len() == 32, 42)?;
                h[148..180].copy_from_slice(payload);
                2
            }
            b"instance-id" => {
                need(payload.len() == 20, 42)?;
                4
            }
            b"system-ready" => {
                need(h[147] == 7, 43)?;
                8
            }
            _ => 0,
        };
        need(flag == 0 || h[147] & (flag | 8) == 0, 43)?;
        h[147] |= flag;
        let hash = Sha384::new()
            .chain_update(b"\x01\0\0\x08:")
            .chain_update(name)
            .chain_update(b":")
            .chain_update(payload)
            .finalize();
        let extended = Sha384::new().chain_update(&h[99..147]).chain_update(hash).finalize();
        h[99..147].copy_from_slice(&extended);
        d = &d[end..];
    }
    meter();
    Ok(())
}
