#!/bin/sh
# Tests the contract, builds it with its source address inside, and checks that
# the address is there. Usage: SOURCE_REPO=github:owner/repo sh build.sh <folder>
set -eu
out=$1
cargo test --locked --color never
stellar contract build --locked --meta "source_repo=$SOURCE_REPO" --out-dir "$out/build"
mv "$out/build/entrambi_contract.wasm" "$out/entrambi.wasm"
stellar contract info meta --wasm "$out/entrambi.wasm" | tee "$out/meta.txt"
grep -qF "$SOURCE_REPO" "$out/meta.txt"
sha256sum "$out/entrambi.wasm"
