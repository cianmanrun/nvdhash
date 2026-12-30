use base64::{Engine, engine::general_purpose::STANDARD as B64};
use litesvm::LiteSVM;
use serde_json::{Value, json};
use solana_account::Account;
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
    let mut vm = LiteSVM::new().with_transaction_history(0).with_log_bytes_limit(Some(50000));
    let mut rent: Rent = vm.get_sysvar();
    rent.lamports_per_byte = state["rentLamportsPerByte"].as_u64().unwrap();
    vm.set_sysvar(&rent);
    let mut clock: Clock = vm.get_sysvar();
    clock.slot = state["slot"].as_u64().unwrap();
    clock.epoch = clock.slot / 432000;
    clock.unix_timestamp = state["time"].as_i64().unwrap();
    vm.set_sysvar(&clock);
    for (k, a) in state["accounts"].as_object().unwrap() {
        if !a.is_null() && a["executable"] == false {
            set(&mut vm, k.parse().unwrap(), a);
        }
    }
    for k in read("fixtures/programs.json").as_object().unwrap().keys() {
        let addr: Address = k.parse().unwrap();
        vm.add_program(addr, &fs::read(format!("fixtures/{k}.so")).unwrap()).unwrap();
    }
    let probe: Address = std::env::args().nth(1).unwrap().parse().unwrap();
    vm.add_program(probe, &fs::read("target/sbpfv3-solana-solana/release/swap_probe.so").unwrap()).unwrap();
    println!("{}", json!({"blockhash": vm.latest_blockhash().to_string()}));
    let mut original = None;
    for line in io::stdin().lock().lines() {
        let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if q["save"] == true {
            original = Some(vm.clone());
        }
        if q["reset"] == true {
            vm = original.as_ref().unwrap().clone();
        }
        if let Some(map) = q["set"].as_object() {
            for (k, a) in map {
                set(&mut vm, k.parse().unwrap(), a);
            }
        }
        let mut r = json!({});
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
            r["ret"] = json!(B64.encode(m.return_data.data));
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
