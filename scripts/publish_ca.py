"""Publish only ca.json. Requires GitHub CLI write access to cianmanrun/nvdhash."""
import argparse, base64, json, subprocess, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
REPO = 'cianmanrun/nvdhash'
TOPIC = 'nvdhash-d3104365eb37517192feca02'
ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

def valid(s):
    if not 32 <= len(s) <= 44 or not all(c in ALPHABET for c in s):
        return False
    n = 0
    for c in s:
        n = n*58 + ALPHABET.index(c)
    return (n.bit_length()+7)//8 + len(s)-len(s.lstrip('1')) == 32

def gh(path, data=None):
    args = ['gh','api','--hostname','github.com',f'repos/{REPO}/contents/ca.json'+path]
    if data is not None:
        args.extend(['-X','PUT','--input','-'])
    raw = None if data is None else json.dumps(data).encode()
    return json.loads(subprocess.check_output(args,input=raw,timeout=20))

def notify(topic, revision):
    # Public hints contain no address. Clients check the authoritative branch.
    req=urllib.request.Request('https://ntfy.sh/'+topic,data=str(revision).encode(),
        headers={'Content-Type':'text/plain','Cache':'yes','Firebase':'no'})
    try:
        with urllib.request.urlopen(req,timeout=6) as r:
            return r.status
    except OSError as ex:
        print('Refresh notification unavailable.',ex,flush=True)
        return None

def publish(mint, test=False):
    if mint and not valid(mint): raise ValueError('Expected a 32-byte base58 Solana mint')
    ref = 'ca-check' if test else 'runtime'
    topic = TOPIC + ('-check' if test else '')
    initial = time.time()
    state = Path(__file__).resolve().parents[1]/'.git'/('ca-'+ref+'.json')
    if state.is_file():
        src = json.loads(state.read_text())
    else:
        head = gh('?ref='+ref)
        src = dict(sha=head['sha'], revision=json.loads(base64.b64decode(head['content']))['revision'])
    rev = max(time.time_ns()//1_000_000, src['revision']+1)
    value = dict(mint=mint,revision=rev)
    payload = base64.b64encode((json.dumps(value,separators=(',',':'))+'\n').encode()).decode()
    with ThreadPoolExecutor(max_workers=1) as pool:
        hint = pool.submit(notify,topic,rev)
        try:
            result = gh('',dict(sha=src['sha'],branch=ref,content=payload,message='Update contract configuration on '+ref))
        except subprocess.SubprocessError:
            # Conflicting edits must be checked before retrying.
            state.unlink(missing_ok=True)
            raise
        written = time.time()
        if state.parent.is_dir():
            state.write_text(json.dumps(dict(sha=result['content']['sha'],revision=rev)))
        print('Committed',ref,result['commit']['sha'],value,'at',written,flush=True)
        if not hint.result() or written-rev/1000>2:
            print('Retry refresh',notify(topic,rev),flush=True)
    return initial,written,rev

if __name__ == '__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('action',choices=('set','clear'))
    ap.add_argument('address',nargs='?')
    ap.add_argument('--check-only-branch',action='store_true',help='Publish to the isolated qa branch only')
    args=ap.parse_args()
    if (args.action=='set')!=bool(args.address): ap.error('Use set MINT or clear')
    publish(args.address or '',args.check_only_branch)
