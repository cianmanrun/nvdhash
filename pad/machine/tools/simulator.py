"""Launch only the official SDK simulator, with a fresh mock CA and app root."""
import json
import os
import secrets
import subprocess
import tomllib
from pathlib import Path


def memory_file(data):
    fd = os.memfd_create("selora-dstack", flags=0)
    os.write(fd, data.encode())
    os.lseek(fd, 0, os.SEEK_SET)
    return f"/proc/self/fd/{fd}"


os.umask(0o077)
home = Path(os.environ.get("SELORA_SIM_HOME", ".."))
sdk = home / "dstack-0.6.9/sdk/simulator"
if os.environ.get("SELORA_SIM_RAM") == "1":
    subprocess.run(["mount", "-t", "tmpfs", "-o", "size=1M,nodev,nosuid,noexec,mode=700",
                    "tmpfs", "s"], check=True)
material = subprocess.check_output([
    "openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
    "-nodes", "-subj", "/CN=Selora Test CA", "-days", "1", "-keyout", "-", "-out", "-"
], text=True, stderr=subprocess.DEVNULL)
cert = material.index("-----BEGIN CERTIFICATE-----")
keys = memory_file(json.dumps({
    "k256_key": secrets.token_hex(32), "k256_signature": "",
    "disk_crypt_key": secrets.token_hex(32), "gateway_app_id": "",
    "ca_cert": material[cert:], "key_provider": {"None": {"key": material[:cert]}}
}))
config = (sdk / "dstack.toml").read_text()
config = config.replace("unix:./", "unix:./s/")
for name in ("attestation.bin", "app-compose.json", "sys-config.json"):
    config = config.replace(f'"{name}"', f'"{sdk / name}"')
config = config.replace("appkeys.json", keys).replace("workers = 8", "workers = 2")
config = config.replace("patch_report_data = true", f'mock_attestation_seed = "{secrets.token_hex(32)}"')
os.execve(home / "dstack-simulator", ["dstack-simulator", "-c", memory_file(json.dumps(tomllib.loads(config)))],
          {"RUST_LOG": "error"})
