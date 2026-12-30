"""Prepare an immutable, read-only nginx mirror of a reviewed, single-platform OCI image."""
import hashlib
import json
import pathlib
import re
import sys
import tarfile

trusted = "e091c6baf4f0dae5c3b3f301e5b5c9428e51f049aec399bbadcb30dcb0199830"
archive = "482a253c32fdd6e2d1fc2704ce6bdf14b8eaed90a312add2d50845dde336f40c"

src = pathlib.Path(sys.argv[1])
dest = pathlib.Path("/opt/tensum/images") / trusted
with src.open("rb") as f:
    if hashlib.file_digest(f, "sha256").hexdigest() != archive:
        raise ValueError("Wrong archive digest")
dest.mkdir(parents=True, exist_ok=True)
dest.parent.chmod(0o755)
dest.chmod(0o755)
rules = ['location = /v2/ { limit_except GET HEAD { deny all; } add_header Docker-Distribution-Api-Version registry/2.0; return 200 "{}"; }']
with tarfile.open(src, "r") as tar:
    def install(digest, resource, media):
        if not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("Malformed digest")
        data = tar.extractfile("blobs/sha256/" + digest).read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("OCI content mismatch")
        out = dest / digest
        out.write_bytes(data)
        out.chmod(0o644)
        rules.append(f"""location = /v2/tensum-cpu/{resource}/sha256:{digest} {{
    limit_except GET HEAD {{ deny all; }}
    alias {out};
    default_type {media};
    add_header Docker-Content-Digest sha256:{digest} always;
    add_header Docker-Distribution-Api-Version registry/2.0 always;
}}""")
        return data

    manifest = json.loads(install(trusted, "manifests", "application/vnd.oci.image.manifest.v1+json"))
    if manifest["mediaType"] != "application/vnd.oci.image.manifest.v1+json":
        raise ValueError("Expected a single-platform OCI manifest")
    for item in [manifest["config"], *manifest["layers"]]:
        digest = item["digest"].removeprefix("sha256:")
        blob = install(digest, "blobs", "application/octet-stream")
        if len(blob) != item["size"]:
            raise ValueError("OCI size mismatch")
        if item is manifest["config"]:
            config = json.loads(blob)
            if config["os"] != "linux" or config["architecture"] != "amd64":
                raise ValueError("Unexpected platform")
print("\n".join(dict.fromkeys(rules)))
