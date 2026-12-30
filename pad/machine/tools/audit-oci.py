"""Verify the CPU OCI archive, all layer entries (including hidden ones) and source bytes."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tarfile


def require(condition, label):
    if not condition:
        raise ValueError(label)


def sha(body):
    return 'sha256:' + hashlib.sha256(body).hexdigest()


def scan(body, name):
    require(not body.startswith(b'GGUF'), name)
    require(not re.search(rb'-----BEGIN [\w ]*PRIVATE KEY-----\s+[a-zA-Z0-9+/]{32}', body), name)
    require(not re.search(rb'(?:PHALA_API_KEY|AWS_SECRET_ACCESS_KEY)=[^ \r\n]{8}|gh[pousr]_[A-Za-z0-9]{32}', body), name)


def audit(directory):
    oci = directory / 'machine.oci.tar'
    with tarfile.open(oci, 'r:') as archive:
        seen = {'oci-layout', 'index.json', 'blobs', 'blobs/sha256'}

        def get(desc):
            name = 'blobs/' + desc['digest'].replace(':', '/')
            seen.add(name)
            data = archive.extractfile(name).read()
            require(len(data) == desc['size'] and sha(data) == desc['digest'], name)
            return data

        ref, = json.load(archive.extractfile('index.json'))['manifests']
        require(ref['digest'] == (directory / 'digest.txt').read_text().strip(), 'manifest')
        manifest = json.loads(get(ref))
        config = get(manifest['config'])
        scan(config, 'image config')
        info = json.loads(config)
        cfg = info['config']
        require((info['os'], info['architecture'], cfg['User']) == ('linux', 'amd64', '1000:1000'), 'platform')
        require(set(cfg['ExposedPorts']) == {'41240/tcp'} and 'INFERENCE_DEVICE=cpu' in cfg['Env'], 'runtime')
        require({e.split('=')[0] for e in cfg['Env']} ==
                {'PATH', 'NODE_ENV', 'HOST', 'DATA_DIR', 'LD_LIBRARY_PATH', 'INFERENCE_DEVICE'}, 'environment')
        files = {}
        sources = {'gguf.mjs', 'identity.mjs', 'inference.mjs', 'server.mjs', 'vault.mjs', 'package.json'}
        sources.update(p.as_posix() for p in Path('client').glob('*.js'))
        expanded = 0
        layers = manifest['layers']
        require(len(layers) == len(info['rootfs']['diff_ids']), 'layers')
        for desc, diff in zip(layers, info['rootfs']['diff_ids']):
            data = gzip.decompress(get(desc))
            expanded += len(data)
            require(sha(data) == diff, 'diff ID')
            with tarfile.open(fileobj=io.BytesIO(data), mode='r:') as layer:
                for entry in layer:
                    name = entry.name
                    require(not re.search(r'(^/|\.\.|\.wh\.|cuda|cublas|nvidia|\.cache|/(?:test|tools|node_modules|data|\.git)(?:/|$))',
                                          name, re.I), name)
                    if entry.isdir():
                        continue
                    require(name not in files, name)
                    if entry.issym():
                        target = entry.linkname
                        require(name.startswith('opt/llama/lib') and re.fullmatch(r'lib[\w.-]+\.so[.\d]*', target), name)
                        files[name] = target
                        continue
                    require(entry.isfile(), name)
                    content = layer.extractfile(entry).read()
                    scan(content, name)
                    files[name] = sha(content)
                    if name.startswith('opt/machine/'):
                        path = name[len('opt/machine/'):]
                        require(path in sources and Path(path).read_bytes() == content, name)
                        sources.remove(path)
                    elif name not in ('etc/passwd', 'etc/group', 'opt/llama/LICENSE'):
                        require(re.fullmatch(r'(?:usr/local/bin/node|usr/bin/prlimit|opt/llama/llama-server|'
                                             r'(?:(?:usr/)?lib/x86_64-linux-gnu|lib64|opt/llama)/[\w.+-]+\.so[.\d]*)', name)
                                and content.startswith(b'\x7fELF'), name)
        require(not sources and len(archive.getnames()) == len(seen) and set(archive.getnames()) == seen, 'inventory')
        return dict(manifest=ref['digest'], config=manifest['config']['digest'], archiveBytes=oci.stat().st_size,
                    archiveSHA256=sha(oci.read_bytes()), layerBytes=sum(r['size'] for r in layers), expandedBytes=expanded,
                    layers=len(layers), entries=len(files), files=files)


if __name__ == '__main__':
    first = None
    for arg in sys.argv[1:]:
        result = audit(Path(arg))
        if first:
            require(result['manifest'] == first['manifest'] and result['files'] == first['files'], 'rebuild mismatch')
        first = result
        (Path(arg) / 'audit.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf8')
        print(arg, {k: v for k, v in result.items() if k != 'files'})
    require(first, 'Supply one or more build directories.')
