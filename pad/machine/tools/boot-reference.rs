// Run as a bin target in an isolated copy of dstack-mr v0.6.9.
use anyhow::{ensure, Context, Result};
use dstack_mr::tdx;
use dstack_types::{TdxOsImageMeasurementDocument, VmConfig};
use std::{env, fs, path::PathBuf};

fn main() -> Result<()> {
    let mut args = env::args().skip(1);
    let dir = PathBuf::from(args.next().context("Missing OS directory")?);
    let doc = TdxOsImageMeasurementDocument::new(
        fs::read(dir.join("sha256sum.txt"))?,
        fs::read(dir.join("measurement.tdx.cbor"))?,
    );
    let os = hex::decode("ab7d37e4c0b16cad5131c564787ff17c68d7fa4581d05e1ab1ccbda4d9da77e0")?;
    doc.verify(&os).map_err(anyhow::Error::msg)?;
    let measured = tdx::tdx_os_image_measurement_cbor_for_image_dir(&dir)?;
    ensure!(measured == doc.measurement, "Image differs from the release measurement");
    let variant = doc.decode_measurement().map_err(anyhow::Error::msg)?.tdvf.ovmf_variant;
    let configs: Vec<serde_json::Value> =
        serde_json::from_slice(&fs::read(args.next().context("Missing VM profiles")?)?)?;
    ensure!(!configs.is_empty(), "No VM profiles");
    ensure!(args.next().is_none(), "Unexpected argument");
    let single = configs.len() == 1;
    for config in configs {
        let vm: VmConfig = serde_json::from_value(config.clone())?;
        ensure!(vm.cpu_count > 0 && vm.memory_size > 0, "Missing machine dimensions");
        let hashes = tdx::expected_rtmr0_acpi_hashes(&vm, variant)?;
        let mrs = tdx::tdx_measurements_from_measurement_document(&doc, &vm, &hashes)?;
        if single {
            let direct = tdx::tdx_measurements_for_image_dir_with_acpi_hashes(&dir, &vm, &hashes)?;
            tdx::assert_tdx_mrs_eq(&mrs, &direct)?;
        }
        println!("{}", serde_json::json!({"profile":config,"mrs":mrs,"os_image_hash":hex::encode(&os)}));
    }
    Ok(())
}
