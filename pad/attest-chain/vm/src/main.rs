use base64::{Engine, engine::general_purpose::STANDARD as B64};
use litesvm::LiteSVM;
use serde_json::{Value, json};
use solana_address::Address;
use solana_clock::Clock;
use solana_rent::Rent;
use solana_transaction::versioned::VersionedTransaction;
use std::{
    fs,
    io::{self, BufRead},
};

fn key(x: &Value) -> Address {
    x.as_str().unwrap().parse().unwrap()
}

fn main() {
    // LiteSVM 0.16 内置的主网清单早于 SIMD-0512。只补实读已激活的功能。
    let mut features = LiteSVM::mainnet_feature_set();
    features.activate(&"s512oDwgx8hjMnaQjXfqqrZroVj4HvC6TkN3iSSWXCh".parse().unwrap(), 476496000);
    let mut vm = LiteSVM::default()
        .with_feature_set(features)
        .with_builtins()
        .with_lamports(1_000_000_000_000)
        .with_sysvars()
        .with_feature_accounts()
        .with_default_programs()
        .with_sigverify(true)
        .with_blockhash_check(true)
        .with_precompiles();
    let mut clock: Clock = vm.get_sysvar();
    let mut fork = None;
    for line in io::stdin().lock().lines() {
        let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let mut r = json!({});
        if q["fork"] == true {
            assert!(fork.is_none());
            fork = Some(vm.clone());
        } else if q["restore"] == true {
            vm = fork.take().unwrap();
            clock = vm.get_sysvar();
        }
        if let Some(n) = q["rate"].as_u64() {
            let mut rent: Rent = vm.get_sysvar();
            rent.lamports_per_byte = n;
            vm.set_sysvar(&rent);
        }
        if let Some(t) = q["time"].as_i64() {
            clock.unix_timestamp = t;
            clock.slot += 1;
            vm.set_sysvar(&clock);
            vm.expire_blockhash();
            r["blockhash"] = json!(vm.latest_blockhash().to_string());
        }
        if q["program"].is_string() {
            vm.add_program(key(&q["program"]), &fs::read("target/registry.so").unwrap()).unwrap();
            vm.airdrop(&key(&q["payer"]), 100_000_000_000).unwrap();
            vm.airdrop(&key(&q["sponsor"]), 100_000_000_000).unwrap();
        }
        if let Some(n) = q["rent"].as_u64() {
            r["rent"] = json!(vm.minimum_balance_for_rent_exemption(n as usize));
        }
        if let Some(tx) = q["tx"].as_str() {
            let wire = B64.decode(tx).unwrap();
            assert!(wire.len() <= 1232);
            let tx: VersionedTransaction = wincode::deserialize(&wire).unwrap();
            let payer = tx.message.static_account_keys()[0];
            let before = vm.get_account(&payer).unwrap().lamports;
            let m = match vm.send_transaction(tx) {
                Ok(m) => m,
                Err(e) => {
                    r["error"] = json!(format!("{:?}", e.err));
                    e.meta
                }
            };
            r["debit"] = json!(before as i64 - vm.get_account(&payer).unwrap().lamports as i64);
            r["cu"] = json!(m.compute_units_consumed);
            r["fee"] = json!(m.fee);
            r["logs"] = json!(m.logs);
        }
        if q["get"].is_string() {
            r["account"] = match vm.get_account(&key(&q["get"])) {
                Some(a) => {
                    json!({"lamports":a.lamports, "data":B64.encode(a.data), "owner":a.owner.to_string()})
                }
                None => Value::Null,
            };
        }
        println!("{r}");
    }
}
