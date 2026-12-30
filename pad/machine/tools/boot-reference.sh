#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
profiles=$(realpath "${1:?Supply the reviewed VM profile JSON array}")
source_archive=.cache/dstack/dstack.tar.gz
image_archive=.cache/os-v0.6.9.tar.gz
printf '%s  %s\n' 505e966342e536302cc42f811cd4c83e9ea202f730909c993dd26cf2734dd335 "$source_archive" \
  473ffb99d7673c4aa03c87f9ff392acec39a99a26043fc778a4c0b2131f9a012 "$image_archive" | sha256sum -c - >&2
work=$(mktemp -d "$PWD/.cache/measurement-XXXXXX")
echo "Measurement workspace: $work" >&2
mkdir "$work/os" "$work/src"
tar xzf "$source_archive" -C "$work/src"
tar xzf "$image_archive" -C "$work/os"
os="$work/os/dstack-0.6.9"
(
  cd "$os"
  echo 'ab7d37e4c0b16cad5131c564787ff17c68d7fa4581d05e1ab1ccbda4d9da77e0  sha256sum.txt' | sha256sum -c -
  sha256sum -c sha256sum.txt
) >&2
src="$work/src/dstack-0.6.9/dstack"
mkdir -p "$src/dstack-mr/src/bin"
cp tools/boot-reference.rs "$src/dstack-mr/src/bin/selora-ref.rs"
export PATH="$PWD/.cache/dstack/rust/bin:$PATH"
export CARGO_BUILD_JOBS=2 RAYON_NUM_THREADS=2 CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0
export TMPDIR="$work" CARGO_HOME="${CARGO_HOME:-$PWD/.cache/boot33/cargo}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$src/target}"
cargo build -j 2 --locked --manifest-path "$src/Cargo.toml" -p dstack-mr --bin selora-ref
"$CARGO_TARGET_DIR/debug/selora-ref" "$os" "$profiles"
