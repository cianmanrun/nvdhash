use crate::{state::*, Address, ProgramResult, A};
use pinocchio::{
    cpi::{invoke_signed, Seed, Signer},
    instruction::{InstructionAccount, InstructionView},
};
const MAGIC: &[u8] = b"SELORA\x01";
pub struct Events<'a> {
    id: &'a Address,
    e: &'a A,
    bump: u8,
}
impl<'a> Events<'a> {
    pub fn new(id: &'a Address, e: &'a A, me: &A) -> R<Self> {
        need(me.address() == id && me.executable() && !e.executable() && !e.is_signer())?;
        let bump = pda(id, e, &[b"event"])?;
        Ok(Self { id, e, bump })
    }
    #[inline(never)]
    pub fn emit(&self, kind: u8, fields: &[&[u8]]) -> ProgramResult {
        let mut data = [0; 326];
        put(&mut data, 0, MAGIC);
        data[7] = kind;
        let mut n = 8;
        for f in fields {
            put(&mut data, n, f);
            n += f.len()
        }
        let bump = [self.bump];
        let seeds = [Seed::from(b"event"), Seed::from(&bump)];
        let accounts = [InstructionAccount::readonly_signer(self.e.address())];
        let ix = InstructionView { program_id: self.id, accounts: &accounts, data: &data[..n] };
        invoke_signed(&ix, &[self.e], &[Signer::from(&seeds)])
    }
    pub fn payout(&self, asset: u32, to: &A, amount: u64) -> ProgramResult {
        if amount == 0 {
            return Ok(());
        }
        self.emit(8, &[&asset.to_le_bytes(), to.address().as_ref(), &amount.to_le_bytes()])
    }
}
// 这个 PDA 只在上面的直接自调用中签名，绝不转交给外部程序。
pub fn receive(id: &Address, a: &[A], data: &[u8]) -> ProgramResult {
    let [e] = a else { return Err(BAD) };
    need(data.starts_with(MAGIC) && matches!(data.get(7), Some(1..=8)))?;
    sign(e)?;
    pda(id, e, &[b"event"])?;
    need(unsafe { solana_define_syscall::definitions::sol_get_stack_height() } > 1)
}
