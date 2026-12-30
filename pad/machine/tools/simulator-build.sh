#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache/dstack
cd .cache/dstack
if [[ -x dstack-simulator && -f dstack-0.6.9/sdk/simulator/attestation.bin ]]; then exit 0; fi
[[ "$(uname -sm)" = 'Linux x86_64' ]]

download() {
    if [[ ! -f "$1" ]]; then curl --retry 3 -fsSL "$2" -o "$1.part"; mv "$1.part" "$1"; fi
    printf '%s  %s\n' "$3" "$1" | sha256sum -c -
}

download dstack.tar.gz https://codeload.github.com/Dstack-TEE/dstack/tar.gz/refs/tags/v0.6.9 \
    505e966342e536302cc42f811cd4c83e9ea202f730909c993dd26cf2734dd335
tar xzf dstack.tar.gz dstack-0.6.9/sdk/simulator/{attestation.bin,dstack.toml,sys-config.json,app-compose.json}

toolchain() {
    local pkg="$1-1.101.0-x86_64-unknown-linux-gnu"
    download "$pkg.tar.xz" "https://static.rust-lang.org/dist/2026-12-24/$pkg.tar.xz" "$2"
    tar xf "$pkg.tar.xz"
    bash "$pkg/install.sh" --prefix="$PWD/rust" --disable-ldconfig
}
toolchain rustc e4b015cbd2cc8abd44ab79e97f813e9f6053069ef1cb3093829d2f25e1a6baed
toolchain cargo 3e345d27736d3fd84da125f6d9023c493bceaa3a8a6d5007cb3988a28fbca20e
toolchain rust-std 6114df92459b012144a6cdefd7779549344a115cb145d55541a51cba7719b3b4
download protoc.whl https://files.pythonhosted.org/packages/b5/a8/c1d79ef5ed14bb27dc15d4332af9bbaab280144b2a02676c78fcd07fd5c9/protoc_wheel_0-30.2-py2.py3-none-manylinux1_x86_64.whl \
    de310ef63f2ba9374e052857b4406842c1f2299b656f58a2df2b923e2455d80d
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile
with ZipFile("protoc.whl") as wheel:
    out = Path("rust/bin/protoc")
    out.write_bytes(wheel.read(next(n for n in wheel.namelist() if n.endswith("/bin/protoc"))))
    out.chmod(0o755)
PY

build() {
    local base="$PWD"
    cd stage
    cp -a "$base/rust" .
    tar xzf "$base/dstack.tar.gz"
    export CARGO_HOME="$PWD/cargo" TMPDIR="$PWD/tmp" PATH="$PWD/rust/bin:$PATH"
    export CARGO_PROFILE_DEV_DEBUG=0 CARGO_BUILD_JOBS=2 CARGO_INCREMENTAL=0 RAYON_NUM_THREADS=2
    mkdir -p "$TMPDIR"
    cargo build -j 2 --locked --manifest-path dstack-0.6.9/dstack/Cargo.toml -p dstack-guest-agent-simulator
    cp dstack-0.6.9/dstack/target/debug/dstack-simulator "$base/dstack-simulator"
}
mkdir -p stage
if [[ "$PWD" == /mnt/?/* && "$(uname -r)" == *microsoft* ]]; then
    export -f build
    unshare --mount --propagation private bash -eu -c 'mount -t tmpfs -o size=4G,nodev,nosuid tmpfs stage; build'
else
    build
fi
