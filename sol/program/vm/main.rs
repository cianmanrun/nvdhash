use mollusk_svm::{program, InvocationInspectCallback, Mollusk};
use serde_json::{json, Value};
use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_message::{v1, VersionedMessage};
use solana_program_runtime::invoke_context::InvokeContext;
use solana_pubkey::Pubkey;
use solana_transaction::versioned::VersionedTransaction;
use solana_transaction_context::instruction_accounts::InstructionAccount;
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    io::{self, BufRead, Write},
    panic::{catch_unwind, AssertUnwindSafe},
    rc::Rc,
    str::FromStr,
};

const ID: Pubkey = Pubkey::new_from_array([41; 32]);
const POOL: Pubkey = Pubkey::new_from_array([77; 32]);
const HEAP: u32 = 256 * 1024;
const LIMIT: u64 = 1_400_000;
const SWAP: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../swap");
type Accounts = HashMap<Pubkey, Account>;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Default)]
struct Trace {
    next: usize,
    events: Vec<String>,
    invoked: Vec<String>,
    inspect: bool,
}
struct Inspect(Rc<RefCell<Trace>>);

impl InvocationInspectCallback for Inspect {
    fn before_invocation(
        &self,
        _: &Mollusk,
        _: &Pubkey,
        _: &[u8],
        _: &[InstructionAccount],
        _: &mut InvokeContext,
        _: bool,
    ) {
    }

    fn after_invocation(&self, _: &Mollusk, ctx: &InvokeContext, _: bool) {
        let tx = &ctx.transaction_context;
        let mut trace = self.0.borrow_mut();
        // 每条顶层指令后都收到整笔交易的轨迹，只读新增的自我 CPI。
        let end = tx.get_instruction_trace_length();
        for i in trace.next..end {
            let Ok(ix) = tx.get_instruction_context_at_index_in_trace(i) else { continue };
            if ix.get_stack_height() <= 1 {
                continue;
            }
            let Ok(id) = ix.get_program_key() else { continue };
            if trace.inspect {
                trace.invoked.push(hex::encode(id));
            }
            if id != &ID || !ix.get_instruction_data().starts_with(b"SELORA\x01") {
                continue;
            }
            let Ok(caller) = tx.get_instruction_context_at_index_in_trace(ix.get_index_of_caller()) else {
                continue;
            };
            if caller.get_program_key().ok() == Some(&ID) {
                trace.events.push(hex::encode(ix.get_instruction_data()));
            }
        }
        trace.next = end;
    }
}

fn wire(ix: &[Instruction], payer: &Pubkey, limit: u64) -> usize {
    let config = v1::TransactionConfig::empty()
        .with_compute_unit_limit(limit.min(u32::MAX as u64) as u32)
        .with_heap_size(HEAP);
    let Ok(msg) = v1::Message::try_compile_with_config(payer, ix, Default::default(), config) else { return 0 };
    let tx = VersionedTransaction {
        signatures: vec![Default::default(); msg.header.num_required_signatures as usize],
        message: VersionedMessage::V1(msg),
    };
    wincode::serialize(&tx).map_or(0, |v| v.len())
}

fn key(s: &str) -> Result<Pubkey> {
    let mut b = [0; 32];
    hex::decode_to_slice(s, &mut b)?;
    Ok(Pubkey::new_from_array(b))
}

struct Host {
    m: Mollusk,
    db: Accounts,
    trace: Rc<RefCell<Trace>>,
}

impl Host {
    fn new() -> Result<Self> {
        let mut m = Mollusk::default();
        m.sysvars.rent.lamports_per_byte = 2575;
        m.compute_budget.heap_size = HEAP;
        let trace = Rc::new(RefCell::new(Trace::default()));
        m.invocation_inspect_callback = Box::new(Inspect(trace.clone()));
        let mut db = HashMap::from([program::keyed_account_for_system_program()]);
        let mut args = std::env::args().skip(1);
        for id in [ID, POOL] {
            let path = args.next().ok_or("Missing ELF path")?;
            m.add_program(&id, path.strip_suffix(".so").unwrap_or(&path));
            db.insert(id, program::create_program_account_loader_v3(&id));
        }
        for (address, name) in [
            ("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "token"),
            ("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "associated_token"),
        ] {
            let id = Pubkey::from_str(address)?;
            let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../tmp/mollusk-svm-programs-token-0.15.1/src/elf");
            let elf = std::fs::read(format!("{dir}/{name}.so"))?;
            m.add_program_with_loader_and_elf(&id, &program::loader_keys::LOADER_V2, &elf);
            db.insert(id, program::create_program_account_loader_v2(&elf));
        }
        Ok(Self { m, db, trace })
    }

    fn load(&mut self, address: &str, file: &std::path::Path) -> Result<()> {
        let id = Pubkey::from_str(address)?;
        if let Some(a) = self.db.get(&id) {
            return if a.executable { Ok(()) } else { Err("Program account already occupied".into()) };
        }
        let elf = std::fs::read(file)?;
        self.m.add_program_with_loader_and_elf(&id, &program::loader_keys::LOADER_V3, &elf);
        self.db.insert(id, program::create_program_account_loader_v3(&id));
        Ok(())
    }

    fn snapshot(&mut self, spec: &Value) -> Result<()> {
        let slot = spec["slot"].as_u64().ok_or("Missing snapshot slot")?;
        let venue = spec["venue"].as_u64().ok_or("Missing venue")?;
        let id = match venue {
            1 => "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
            2 => "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
            3 => "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
            _ => return Err("Invalid venue".into()),
        };
        let fee = "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ";
        for k in [id, fee].into_iter().take(if venue == 3 { 1 } else { 2 }) {
            self.load(k, std::path::Path::new(&format!("{SWAP}/fixtures/{k}.so")))?;
        }
        if spec["token22"] == true {
            // 同任务 14 使用已缓存的 LiteSVM Token-2022 实现。
            let path = std::fs::read_dir(format!("{SWAP}/.cargo-home/registry/src"))?
                .filter_map(|entry| entry.ok())
                .map(|e| e.path().join("litesvm-0.16.0/src/programs/elf/spl_token_2022-11.0.0.so"))
                .find(|p| p.is_file())
                .ok_or("Missing Token-2022 ELF")?;
            self.load("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", &path)?;
        }
        self.m.sysvars.clock.slot = slot;
        self.m.sysvars.clock.epoch = slot / 432_000;
        Ok(())
    }

    fn run(&mut self, line: &str) -> Result<Value> {
        let mut req: Value = serde_json::from_str(line)?;
        let mut out = response("");
        let snapshot = !req["snapshot"].is_null();
        if snapshot {
            self.snapshot(&req["snapshot"])?;
        }
        if let Some(rows) = req["set"].as_array_mut() {
            for row in rows {
                let (k, owner, lamports, data): (String, String, String, String) =
                    serde_json::from_value(row.take())?;
                let id = key(&k)?;
                if snapshot && self.db.contains_key(&id) {
                    continue;
                }
                self.db.insert(
                    id,
                    Account {
                        owner: key(&owner)?,
                        lamports: lamports.parse()?,
                        data: hex::decode(data)?,
                        ..Default::default()
                    },
                );
            }
        }
        if let Some(ts) = req["time"].as_i64() {
            self.m.sysvars.clock.unix_timestamp = ts;
        }
        let limit = req["limit"].as_u64().unwrap_or(LIMIT);
        self.m.compute_budget.compute_unit_limit = limit;
        let mut keys = HashSet::new();
        let mut payer = None;
        let mut ix = Vec::new();
        if let Some(rows) = req["ix"].as_array_mut() {
            for row in rows {
                let (data, metas): (String, Vec<(String, u8)>) = serde_json::from_value(row.take())?;
                let mut accounts = Vec::with_capacity(metas.len());
                for (k, flags) in metas {
                    let pubkey = key(&k)?;
                    keys.insert(pubkey);
                    let is_signer = flags & 2 != 0;
                    if is_signer && payer.is_none() {
                        payer = Some(pubkey);
                    }
                    accounts.push(AccountMeta { pubkey, is_signer, is_writable: flags & 1 != 0 });
                }
                ix.push(Instruction { program_id: ID, data: hex::decode(data)?, accounts });
            }
        }
        if !ix.is_empty() {
            let payer = payer.unwrap_or_else(|| {
                let mut k = Pubkey::new_from_array([250; 32]);
                while keys.contains(&k) {
                    k = Pubkey::new_unique();
                }
                k
            });
            let bytes = catch_unwind(|| wire(&ix, &payer, limit)).unwrap_or(0);
            out["bytes"] = json!(bytes);
            let accounts: Vec<_> =
                keys.into_iter().map(|k| (k, self.db.get(&k).cloned().unwrap_or_default())).collect();
            *self.trace.borrow_mut() = Trace { inspect: req["trace"] == true, ..Trace::default() };
            let r = self.m.process_transaction_instructions(&ix, &accounts, Some(&payer));
            out["cu"] = json!(r.compute_units_consumed);
            out["ret"] = json!(hex::encode(r.return_data));
            if r.program_result.is_ok() {
                out["events"] = json!(self.trace.borrow().events);
                if req["trace"] == true {
                    out["invoked"] = json!(self.trace.borrow().invoked);
                }
                if req["dry"] != true {
                    for (k, a) in r.resulting_accounts {
                        if a.lamports == 0 {
                            self.db.remove(&k);
                        } else {
                            self.db.insert(k, a);
                        }
                    }
                }
            } else {
                out["ok"] = json!(false);
                out["err"] = json!(format!("{:?}", r.program_result));
            }
        }
        if let Some(rows) = req["get"].as_array() {
            let mut accounts = Vec::with_capacity(rows.len());
            for val in rows {
                let id = key(val.as_str().ok_or("Invalid account key")?)?;
                let empty = Account::default();
                let a = self.db.get(&id).unwrap_or(&empty);
                accounts.push(json!([
                    hex::encode(id),
                    hex::encode(a.owner),
                    a.lamports.to_string(),
                    hex::encode(&a.data)
                ]));
            }
            out["accounts"] = json!(accounts);
        }
        Ok(out)
    }
}

fn response(err: &str) -> Value {
    json!({"ok":err.is_empty(),"err":err,"cu":0,"bytes":0,"ret":"","events":[],"accounts":[]})
}

fn main() -> Result<()> {
    let mut host = Host::new()?;
    let mut stdout = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let line = line?;
        let out = match catch_unwind(AssertUnwindSafe(|| host.run(&line))) {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => response(&e.to_string()),
            Err(_) => response("Invalid transaction"),
        };
        writeln!(stdout, "{out}")?;
        stdout.flush()?;
    }
    Ok(())
}
