"""Paramis official-token publisher. A separate Ed25519 key authorizes only CA changes."""
import argparse, base64, json, os, time, urllib.request, subprocess
from pathlib import Path
from Crypto.PublicKey import ECC
from Crypto.Signature import eddsa
from publish_ca import valid

HOST='https://154.213.180.100'

def identity(init=False):
    import win32crypt
    root=Path(os.environ['LOCALAPPDATA'])/'Tensum'/'Publisher'
    p=root/'official.dpapi'
    if init and not p.exists():
        root.mkdir(parents=True,exist_ok=True)
        sid=subprocess.check_output(['whoami','/user','/fo','csv','/nh']).decode('ascii','ignore').split(',')[-1].strip().strip('"')
        subprocess.run(['icacls',str(root),'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],check=True,stdout=subprocess.DEVNULL)
        seed=ECC.generate(curve='Ed25519').seed
        with p.open('xb') as out:
            out.write(win32crypt.CryptProtectData(seed,'Tensum CA configuration',None,None,None,1))
    return ECC.construct(curve='Ed25519',seed=win32crypt.CryptUnprotectData(p.read_bytes(),None,None,None,1)[1])

def message(key,mint,revision):
    assert mint=='' or valid(mint)
    wire=f'Paramis/official/v1\n{revision}\n{mint}'.encode()
    signature=eddsa.new(key,'rfc8032').sign(wire)
    return dict(mint=mint,revision=revision,signature=base64.b64encode(signature).decode())

def update(mint):
    if mint and not valid(mint): raise ValueError('Invalid Solana address')
    key=identity()
    rev=time.time_ns()//1_000_000
    start=time.monotonic()
    body=json.dumps(message(key,mint,rev)).encode()
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kw): return None
    opener=urllib.request.build_opener(NoRedirect)
    req=urllib.request.Request(HOST+'/api/official/update',data=body,headers={'Content-Type':'application/json'})
    with opener.open(req,timeout=10) as reply:
        result=json.load(reply)
    if result['revision']!=rev or (result['ca'] or '')!=mint:
        raise RuntimeError('No acknowledgment')
    print('Acknowledged',mint or 'TBA',round(time.monotonic()-start,3),'s',flush=True)
    with opener.open(HOST+'/lab-api/official',timeout=10) as reply:
        check=json.load(reply)
    if check['revision']!=rev or (check['ca'] or '')!=mint:
        raise RuntimeError('Public state differs. Check the current revision.')
    print('Verified public state',check)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['init','set','clear'])
    parser.add_argument('mint',nargs='?')
    args=parser.parse_args()
    if (args.action=='set')!=bool(args.mint): parser.error('Use set MINT, clear or init')
    if args.action=='init':
        key=identity(True)
        print(base64.b64encode(key.public_key().export_key(format='DER')).decode())
    else: update(args.mint or '')

if __name__=='__main__':main()
