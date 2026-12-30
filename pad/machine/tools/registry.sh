# Source from pad/machine in WSL. Never send credentials to the temporary registry.
selora_skopeo() {
  local bin="$PWD/.cache/cpu31/publish"
  LD_LIBRARY_PATH="$bin/usr/lib/x86_64-linux-gnu" "$bin/usr/bin/skopeo" --policy "$PWD/tools/registry-policy.json" "$@"
}
