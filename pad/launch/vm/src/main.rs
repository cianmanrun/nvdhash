use base64::{Engine, engine::general_purpose::STANDARD as B64};
use litesvm::LiteSVM;
use serde_json::{Value, json};
use solana_account::{Account, ReadableAccount};
use solana_address::Address;
use solana_clock::Clock;
use solana_rent::Rent;
use solana_transaction::versioned::VersionedTransaction;
use std::{
    fs,
    io::{self, BufRead},
};

fn read(file: &str) -> Value {
    serde_json::from_slice(&fs::read(file).unwrap()).unwrap()
}
fn key(s: &Value) -> Address {
    s.as_str().unwrap().parse().unwrap()
}
fn set(vm: &mut LiteSVM, address: Address, a: &Value) {
    let data = a["data"].as_str().unwrap_or_else(|| a["data"][0].as_str().unwrap());
    vm.set_account(
        address,
        Account {
            lamports: a["lamports"].as_u64().unwrap(),
            data: B64.decode(data).unwrap(),
            owner: key(&a["owner"]),
            executable: false,
            rent_epoch: u64::MAX,
        },
    )
    .unwrap();
}

fn main() {
    let state = read("fixtures/state.json");
    let mut vm = LiteSVM::new().with_log_bytes_limit(Some(50000));
    let mut rent: Rent = vm.get_sysvar();
    rent.lamports_per_byte = state["rentLamportsPerByte"].as_u64().unwrap();
    vm.set_sysvar(&rent);
    let mut clock: Clock = vm.get_sysvar();
    clock.slot = state["slot"].as_u64().unwrap();
    clock.epoch = clock.slot / 432000;
    clock.unix_timestamp = state["time"].as_i64().unwrap();
    vm.set_sysvar(&clock);
    for (k, a) in state["accounts"].as_object().unwrap() {
        if !a.is_null() && a["executable"] == false && !k.starts_with("Sysvar") {
            set(&mut vm, k.parse().unwrap(), a);
        }
    }
    for k in read("fixtures/programs.json").as_object().unwrap().keys() {
        let addr: Address = k.parse().unwrap();
        vm.add_program(addr, &fs::read(format!("fixtures/{k}.so")).unwrap()).unwrap();
    }
    println!("{}", json!({"blockhash": vm.latest_blockhash().to_string()}));
    for line in io::stdin().lock().lines() {
        let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let mut r = json!({});
        if let Some(users) = q["fund"].as_array() {
            for user in users {
                vm.airdrop(&key(user), 300_000_000_000).unwrap();
            }
        }
        if let Some(len) = q["rent"].as_u64() {
            r["rent"] = json!(vm.minimum_balance_for_rent_exemption(len as usize));
        }
        if q["tick"] == true {
            clock.slot += 3;
            clock.unix_timestamp += 2;
            vm.set_sysvar(&clock);
            vm.expire_blockhash();
            r["blockhash"] = json!(vm.latest_blockhash().to_string());
        }
        if let Some(encoded) = q["simulate"].as_str() {
            let tx: VersionedTransaction = wincode::deserialize(&B64.decode(encoded).unwrap()).unwrap();
            let payer = tx.message.static_account_keys()[0];
            let before = vm.get_account(&payer).map_or(0, |a| a.lamports);
            // 钱包尚未签名。模拟副本不落账，实际发送的 VM 仍校验所有签名。
            match vm.clone().with_sigverify(false).simulate_transaction(tx) {
                Ok(result) => {
                    let after = result.post_accounts.iter().find(|(k, _)| *k == payer)
                        .map(|(_, a)| a.lamports());
                    r = json!({"err":null,"preBalances":[before],"postBalances":[after],"fee":result.meta.fee});
                }
                Err(e) => r["err"] = json!(format!("{:?}", e.err)),
            }
        }
        if let Some(tx) = q["tx"].as_str() {
            let tx: VersionedTransaction = wincode::deserialize(&B64.decode(tx).unwrap()).unwrap();
            let m = match vm.send_transaction(tx) {
                Ok(m) => m,
                Err(e) => {
                    r["error"] = json!(format!("{:?}", e.err));
                    e.meta
                }
            };
            r["cu"] = json!(m.compute_units_consumed);
            r["fee"] = json!(m.fee);
            r["logs"] = json!(m.logs);
            r["inner"] = json!(m.inner_instructions.iter().map(|group| group.iter().map(|ix| {
                let i = &ix.instruction;
                json!({"programIdIndex": i.program_id_index, "accounts":i.accounts,
                    "stackHeight":ix.stack_height, "data":B64.encode(&i.data)})
            }).collect::<Vec<_>>()).collect::<Vec<_>>());
        }
        if let Some(keys) = q["get"].as_array() {
            r["accounts"] = Value::Array(
                keys.iter()
                    .map(|k| match vm.get_account(&key(k)) {
                        Some(a) if !a.executable => json!({"lamports":a.lamports.to_string(),
                        "data":B64.encode(a.data),"owner":a.owner.to_string()}),
                        _ => Value::Null,
                    })
                    .collect(),
            );
        }
        println!("{r}");
    }
}
