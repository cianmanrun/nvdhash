#!/usr/bin/env bash
# 只写新的报告目录和临时 TSM 请求，不安装、不改变驱动状态、不发网络探测。
set -euo pipefail
export LC_ALL=C
umask 077
if (( $# > 1 )); then echo 'Usage: sudo bash vm-probe.sh [new-directory]' >&2; exit 2; fi
if (( $# )); then
  mkdir -m 700 -- "$1"
  out=$(cd -- "$1" && pwd -P)
else
  out=$(mktemp -d "$PWD/selora-probe-XXXXXXXX")
fi
cd -- "$out"
log() { printf '%s\n' "$*" | tee -a summary.txt; }
capture() {
  local file=$1
  shift
  if ! command -v "$1" >/dev/null; then log "MISSING $1 ($file)"; return 1; fi
  if timeout -k 5 30 "$@" >"$file.stdout" 2>"$file.err"; then
    mv -- "$file.stdout" "$file" || exit 1
    log "OK $file"
  else
    log "FAILED $file (exit $?)"
    return 1
  fi
}
log "UTC $(date -u +%FT%TZ)"
log "UID $EUID"
capture kernel.txt uname -srvmo || :
capture disk.txt df -hT -x tmpfs -x devtmpfs --local || :
capture memory.txt free -b || :
capture swaps.txt cat /proc/swaps || :
capture limits.txt cat /proc/self/limits || :
capture docker.txt docker --version || :
capture listeners.txt ss -H -lntu || :
capture addresses.txt ip -brief address show scope global || :
capture routes.txt ip route show default || :
capture firewall.txt ufw status || :
if command -v nft >/dev/null; then
  capture nft.txt nft list ruleset || :
fi
log 'PUBLIC INBOUND UNKNOWN: check provider mappings/firewall and verify HTTPS from an authorized external client.'
capture tsm.txt ls -ld /sys/kernel/config/tsm/report || :
if ! command -v python3 >/dev/null; then
  log 'MISSING python3 (quote capture requires the Ubuntu system interpreter)'
elif timeout -k 5 60 python3 -I - >quote.log 2>&1 <<'PY'
import secrets, signal, struct
from pathlib import Path

def stop(*args):
    raise TimeoutError('TSM deadline exceeded')

signal.signal(signal.SIGTERM, stop)
root = Path('/sys/kernel/config/tsm/report')
d = root / ('selora-probe-' + secrets.token_hex(16))
data = bytes(range(64))
print('report_data', data.hex(), flush=True)
d.mkdir()
try:
    before = int((d/'generation').read_text())
    if before != 0:
        raise ValueError('TSM initial generation is not zero')
    with (d/'inblob').open('wb', buffering=0) as f:
        if f.write(data) != 64:
            raise ValueError('TSM short write')
    with (d/'outblob').open('rb') as f:
        q = f.read(65537)
    after = int((d/'generation').read_text())
    print('generation', before, after, 'outblob_bytes', len(q))
    if after != before + 1:
        raise ValueError('TSM generation race')
    if not 636 < len(q) <= 65536 or struct.unpack_from('<HHI', q) != (4, 2, 129):
        raise ValueError('Not a TDX v4 quote')
    end = 636 + struct.unpack_from('<I', q, 632)[0]
    if end <= 636 or end > len(q) or any(q[end:]):
        raise ValueError('Invalid quote length or nonzero padding')
    if q[568:632] != data:
        raise ValueError('TSM report_data mismatch')
    print('quote_bytes', end)
finally:
    d.rmdir()
Path('quote.hex').write_text(q[:end].hex() + '\n')
PY
then
  log 'OK quote.hex (fixed 00..3f, not a registration challenge)'
else
  log "FAILED quote (exit $?, see quote.log, check sudo and configfs-tsm)"
fi
capture nvidia-smi.txt nvidia-smi || :
capture gpu-info.txt nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version,vbios_version --format=csv || :
capture conf-compute.txt nvidia-smi conf-compute -q || :
capture cc.txt nvidia-smi conf-compute -f || :
capture devtools.txt nvidia-smi conf-compute -d || :
if command -v nvattest >/dev/null; then
  capture nvattest.txt nvattest version || :
  nonce=000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f
  if timeout -k 5 300 nvattest collect-evidence --device gpu --nonce "$nonce" --format json >gpu.stdout 2>gpu.err; then
    mv -- gpu.stdout gpu.json
    log "OK gpu.json (fixed nonce $nonce)"
  else
    log "FAILED nvattest collect-evidence (exit $?, see gpu.err)"
  fi
else
  log 'MISSING nvattest (requires NVIDIA Attestation SDK C++ CLI, libnvat and NVML)'
fi
log "Output $out"
if (( EUID == 0 )) && [[ ${SUDO_UID:-} =~ ^[0-9]+$ && ${SUDO_GID:-} =~ ^[0-9]+$ ]]; then
  chown -- "$SUDO_UID:$SUDO_GID" ./*
  chown -- "$SUDO_UID:$SUDO_GID" .
fi
