#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL=C SOURCE_DATE_EPOCH=1 BUILDX_NO_DEFAULT_ATTESTATIONS=1 BUILDX_GIT_INFO=0
tag=${1:-}
[[ $# -le 2 && $tag =~ ^ghcr\.io/[a-z0-9._-]+/selora-machine:[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] ||
  { echo 'Usage: bash tools/build.sh ghcr.io/owner/selora-machine:tag [--push]' >&2; exit 2; }
dir=${RELEASE_DIR:-.cache/release}
case "${MACHINE_PROFILE:-h100}" in
  cpu) recipe=Dockerfile.cpu ;;
  h100) recipe=Dockerfile ;;
  *) echo 'Expected MACHINE_PROFILE=cpu or h100.' >&2; exit 2 ;;
esac
oci="$dir/machine.oci.tar"
digest() {
  python3 - "$1" <<'PY'
import hashlib, json, sys, tarfile
with tarfile.open(sys.argv[1], 'r:') as archive:
    def read(name):
        return archive.extractfile(name).read()
    def check(desc):
        alg, value = desc['digest'].split(':')
        if alg != 'sha256' or len(value) != 64:
            raise ValueError('Unexpected digest')
        with archive.extractfile('blobs/sha256/' + value) as src:
            h = hashlib.sha256()
            while part := src.read(1024*1024):
                h.update(part)
        if h.hexdigest() != value:
            raise ValueError('Invalid OCI blob')
        return 'blobs/sha256/' + value
    (ref,) = json.loads(read('index.json'))['manifests']
    image = json.loads(read(check(ref)))
    config = json.loads(read(check(image['config'])))
    if (config['os'],config['architecture']) != ('linux','amd64'):
        raise ValueError('Unexpected image platform')
    for layer in image['layers']:
        check(layer)
    print(ref['digest'])
PY
}
case "${2:-}" in
  --push)
    test "$tag" = "$(cat "$dir/tag.txt")"
    sha=$(digest "$oci")
    test "$sha" = "$(cat "$dir/digest.txt")"
    printf 'Publishing %s@%s\n' "${tag%:*}" "$sha"
    skopeo copy --preserve-digests "oci-archive:$oci" "docker://$tag"
    remote=$(skopeo inspect --raw "docker://$tag" | sha256sum)
    test "sha256:${remote%% *}" = "$sha"
    printf '%s@%s\n' "${tag%:*}" "$sha"
    exit 0 ;;
  '') ;;
  *) exit 2 ;;
esac
[[ $(uname -sm) == 'Linux x86_64' ]]
mkdir -p .cache
bx=.cache/buildx-v0.39.1.linux-amd64
if [[ ! -f "$bx" ]]; then
  curl --disable --proto '=https' --proto-redir '=https' -fsSL -o "$bx.part" \
    https://github.com/docker/buildx/releases/download/v0.39.1/buildx-v0.39.1.linux-amd64
  mv "$bx.part" "$bx"
fi
echo "903090816da68f8bc1a2ff5346dd163a5adacfce4548d003c75df42cd47a9bf4  $bx" | sha256sum -c -
chmod +x "$bx"
"$bx" version
mkdir "$dir" || { echo 'Use a clean checkout to avoid overwriting a release.' >&2; exit 1; }
builder="selora-$$-$RANDOM"
"$bx" create --name "$builder" --driver docker-container \
  --driver-opt cpu-quota=200000,cpu-period=100000,image=moby/buildkit:v0.35.2@sha256:8733a13224e377fe2559853a728b8fe73f07aa810a159bfd8120b0e83750c483
trap '"$bx" rm "$builder" >/dev/null' EXIT
files=("$recipe" .dockerignore package.json gguf.mjs identity.mjs inference.mjs server.mjs vault.mjs client/*.js
  test/fixture.mjs test/gguf.test.mjs test/vault.test.mjs)
for f in "${files[@]}"; do [[ -f "$f" && ! -L "$f" ]]; done
sha256sum "${files[@]}" > "$dir/inputs.sha256"
sha256sum tools/build.sh "$bx" > "$dir/toolchain.sha256"
exec > >(tee "$dir/build.log") 2>&1
tar --format=gnu --sort=name --owner=0 --group=0 --numeric-owner --mode=0644 --mtime=@1 -cf - "${files[@]}" |
  "$bx" build --builder "$builder" --file "$recipe" --platform linux/amd64 --network none \
    --build-arg SOURCE_DATE_EPOCH=1 --provenance=false --sbom=false --progress=plain \
    --metadata-file "$dir/build.json" --tag "$tag" \
    --output "type=oci,dest=$oci,oci-mediatypes=true,compression=gzip,compression-level=6,rewrite-timestamp=true" -
sha=$(digest "$oci")
printf '%s\n' "$sha" > "$dir/digest.txt"
printf '%s\n' "$tag" > "$dir/tag.txt"
printf '%s@%s\n' "${tag%:*}" "$sha"
