use super::*;

// 本机每轮只嵌入三把一次性见证公钥。没有私钥文件或可抢先初始化的管理员。
const KEYS: &[u8; 96] = include_bytes!("../../.cache/witness.bin");
const QE_SIGNER: [u8; 33] = hex(b"0243451bcc73c9d5917caf766e61af3fe98087dd4f13257b261e851897799dd13d");
const SIZE: usize = 279;
fn witness(a: &A) -> bool {
    a.is_signer() && KEYS.chunks_exact(32).any(|k| k == a.address().as_ref())
}
fn time(b: &[u8], p: usize) -> i64 {
    i64::from_le_bytes(b[p..p + 8].try_into().unwrap())
}
pub fn check(id: &Address, a: &A) -> ProgramResult {
    need(a.owned_by(id) && a.data_len() == SIZE && a.try_borrow()?[0] == 9, 10)
}
pub fn valid(s: &[u8], now: i64, finalizing: bool) -> ProgramResult {
    need(s[1] == 0, 11)?;
    let (from, until, seen) = (time(s, 139), time(s, 147), time(s, 155));
    need(0 < from && from <= seen && seen <= now && now < until, 12)?;
    need(now - seen < 600, 13)?;
    need(!finalizing || now >= time(s, 2), 14)
}
// PCS v4 的 UTC 秒格式。严格限定本世纪，2100 起拒绝而非套用闰年近似。
fn utc(s: &[u8]) -> Result<i64, ProgramError> {
    let two = |p: usize| -> Result<i64, ProgramError> {
        let (a, b) = (s[p], s[p + 1]);
        need(a.is_ascii_digit() && b.is_ascii_digit(), 18)?;
        Ok(((a - b'0') * 10 + (b - b'0')) as i64)
    };
    need(
        s.len() == 20
            && &s[0..2] == b"20"
            && s[4] == b'-'
            && s[7] == b'-'
            && s[10] == b'T'
            && s[13] == b':'
            && s[16] == b':'
            && s[19] == b'Z',
        18,
    )?;
    let (y, m, d, h, min, sec) = (two(2)?, two(5)? as usize, two(8)?, two(11)?, two(14)?, two(17)?);
    let months = [31, if y % 4 == 0 { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    need((1..=12).contains(&m) && d > 0 && d <= months[m - 1] && h < 24 && min < 60 && sec < 60, 18)?;
    let days = 365 * y + (y + 3) / 4 + months[..m - 1].iter().sum::<i64>() + d - 1;
    Ok(946684800 + 86400 * days + 3600 * h + 60 * min + sec)
}
#[inline(never)]
pub fn identity(id: &Address, x: &A, b: &[u8], challenge: bool) -> Result<Hash, ProgramError> {
    let list = Instructions::try_from(x)?;
    let prev = list.get_instruction_relative(-1)?;
    let msg = prev.get_instruction_data().get(113..).ok_or(BAD)?;
    require_r1(id, &list, &prev, &QE_SIGNER, msg, None)?;
    let prefix = br#"{"id":"TD_QE","version":2,"issueDate":""#;
    let sep = br#"","nextUpdate":""#;
    let (i, j) = (prefix.len(), prefix.len() + 20 + sep.len());
    need(
        msg.len() > j + 20 && msg.starts_with(prefix) && &msg[i + 20..j] == sep && msg[j + 20] == b'"',
        18,
    )?;
    let issue = utc(&msg[i..i + 20])?;
    let until = utc(&msg[j..j + 20])?;
    let digest = sha(&[msg]);
    if challenge {
        need(msg[i..i + 20] > b[195..215] && issue <= Clock::get()?.unix_timestamp, 17)?;
    } else {
        need(
            msg[i..i + 20] == b[195..215]
                && digest == b[247..279]
                && issue <= time(b, 139)
                && time(b, 147) <= until,
            19,
        )?;
    }
    Ok(digest)
}
pub fn process(id: &Address, a: &[A], op: u8, d: &[u8]) -> ProgramResult {
    match (op, a) {
        (0, [p, s, x, y, sys]) => {
            need(witness(x) && witness(y) && x.address() != y.address(), 15)?;
            need(d.len() == 237 && matches!(d[0], 2 | 3), 16)?;
            let now = Clock::get()?.unix_timestamp;
            create(id, p, s, sys, &[b"intel", &d[153..185]], SIZE)?;
            let mut account = *s;
            let mut b = account.try_borrow_mut()?;
            b[0] = 9;
            b[2..10].copy_from_slice(&(now + 60).to_le_bytes());
            b[10..215].copy_from_slice(&d[..205]);
            b[247..279].copy_from_slice(&d[205..]);
            valid(&b, now, false)
        }
        (8, [s, x]) | (9, [s, x]) => {
            check(id, s)?;
            need(s.is_writable(), 10)?;
            let mut account = *s;
            let mut b = account.try_borrow_mut()?;
            need(b[1] == 0, 11)?;
            if op == 8 {
                // 任意一名见证者都可提交异议材料摘要，不能改写原结论或恢复。
                need(witness(x) && d.len() == 32 && d != [0; 32], 15)?;
                b[215..247].copy_from_slice(d);
            } else {
                // 任何人可提交同一 Intel 签名键签发、issueDate 更晚的 TD_QE 身份。
                need(d.is_empty(), 16)?;
                let digest = identity(id, x, &b, true)?;
                b[215..247].copy_from_slice(&digest);
            }
            b[1] = op;
            Ok(())
        }
        _ => Err(BAD),
    }
}
