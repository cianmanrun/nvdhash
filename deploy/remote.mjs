import { unbase58 } from '../app/pool/wire.mjs'
import { registry } from '../pad/server/registry.mjs'

export const nginxPath = '/etc/nginx/sites-available/selora'
const domainRE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
export function validateTarget({domain, host, key}) {
  if (typeof domain !== 'string' || typeof host !== 'string' ||
      !domainRE.test(domain) ||
      !/^[a-z]+@[\w.-]+$/.test(host) || !key || typeof key !== 'string') throw Error('Invalid deployment target')
}

export function machinesScript(rows, domain='seloradark.com') {
  if (typeof domain !== 'string' || !domainRE.test(domain)) throw Error('Invalid deployment domain')
  if (!Array.isArray(rows) || !rows.length || rows.length > 16) throw Error('名单为空或太长')
  registry(rows,'https://' + domain)
  for (const m of rows) {
    if (m.platform === 'tdx-vm') continue
    const fields = Object.keys(m).sort().join(',')
    if (!['address,appId,bootHash,composeHash,publicKey','address,appId,bootHash,composeHash,mint,publicKey'].includes(fields) ||
        !/^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(m.publicKey) ||
        !/^https:\/\/[0-9a-f]{40}-41240\.dstack-[a-z0-9-]+\.phala\.network$/.test(m.address) ||
        !/^[0-9a-f]{64}$/.test(m.composeHash) || !/^[0-9a-f]{64}$/.test(m.bootHash) ||
        !/^[0-9a-f]{40}$/.test(m.appId) || !m.address.includes(m.appId)) throw Error('名单里有不合格的一项')
  }
  const json = JSON.stringify(rows)
  if (/['\n\\]/.test(json)) throw Error('名单里有不能写进环境文件的字符')
  return `umask 077
f=/etc/selora/env
test -f "$f" && test ! -L "$f" || exit 1
b=$(mktemp "$f.bak.XXXXXXXX")
cp -p "$f" "$b"
t=$(mktemp "$f.new.XXXXXXXX")
trap 'rm -f "$t"' EXIT
awk '!/^[[:space:]]*MACHINES_JSON[[:space:]]*=/' "$f" > "$t"
cat >> "$t" <<'ROW'
MACHINES_JSON='${json}'
ROW
chown --reference="$f" "$t"
chmod --reference="$f" "$t"
mv -fT "$t" "$f"
echo "MACHINES_JSON saved (${rows.length}), backup $b (restart required)"`
}

export function envScript(pair, domain) {
  const [,key,value] = /^([A-Z_]+)=([a-zA-Z0-9.:/-]+)$/.exec(pair ?? '') || []
  const address = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && unbase58(s).length === 32 && !/^1+$/.test(s)
  const valid = {
    PUBLIC_ORIGIN: s => s === 'https://' + domain || s === 'https://www.' + domain,
    DATA_DIR: s => s === '/var/lib/selora',
    TRUST_PROXY: s => s === '1' || s === '0',
    PLATFORM_WALLET: address, SOL_USD_POOL: address, MIGRATION_PAYER: address,
    MIGRATION_PAYER_FILE: s => s === '/etc/selora/migration-payer.json'
  }
  if (!Object.hasOwn(valid,key) || !valid[key](value)) throw Error('Unsupported environment key or invalid value')
  return `umask 077
file=/etc/selora/env
test ! -L "$file"
test -f "$file" || install -m 600 /dev/null "$file"
backup=$(mktemp "$file.bak.XXXXXXXX")
cat "$file" > "$backup"
tmp=$(mktemp "$file.tmp.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
awk '!/^[[:space:]]*${key}[[:space:]]*=/' "$file" > "$tmp"
printf '%s\\n' '${pair}' >> "$tmp"
mv -fT "$tmp" "$file"
echo "${key} saved, backup $backup (restart required)"`
}

// Certbot 会改监听、证书和跳转。只换站点内的反代段，首次升级识别旧模板，遇到未知布局停止。
export function mergeNginx(old, next) {
  const block = /  # selora proxy begin[\s\S]*?  # selora proxy end/g
  const legacy = /^  client_max_body_size 256k;\r?\n  proxy_http_version 1\.1;[\s\S]*?^  location \/ \{ limit_req zone=selora burst=300 nodelay; proxy_pass http:\/\/127\.0\.0\.1:41112;[^\n]*\}/gm
  const chunks = next.match(block), previous = old.match(block) || old.match(legacy)
  if (chunks?.length!==1 || previous?.length!==1 || /\b(?:listen|ssl[\w_]*|include)\s/.test(previous[0]) ||
      !old.includes(next.match(/server_name [^;]+;/)[0]) ||
      !old.includes('zone=selora:10m rate=40r/s;')) throw Error('Unknown nginx layout, no changes made')
  return old.replace(previous[0], () => chunks[0])
}

export function nginxScript(conf) {
  return `site=${nginxPath}
backup=$(mktemp "$site.bak.XXXXXXXX")
cp -p "$site" "$backup"
tmp=$(mktemp "$site.tmp.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
printf %s '${Buffer.from(conf).toString('base64')}' | base64 -d > "$tmp"
chmod --reference="$site" "$tmp"
echo "nginx backup $backup"
mv -fT "$tmp" "$site"
reload=0
if nginx -t; then
  reload=1
  if systemctl reload nginx; then echo "nginx ok"; exit 0; fi
fi
cp -p "$backup" "$tmp"
mv -fT "$tmp" "$site"
if [ "$reload" = 1 ]; then nginx -t && systemctl reload nginx; fi
echo "nginx update failed, previous file restored" >&2
exit 1`
}

const paths = `base=/opt/selora
current=$base/current
previous=$base/previous
old=$(readlink -e "$current" || true)
switch_to() {
  ln -sfnT "$1" "$current" || return 1
  systemctl restart selora
}`

export function releaseScript(id, archive) {
  if (!/^\d{14}$/.test(id) || !/^\/tmp\/selora-[a-f0-9]{32}\.tgz$/.test(archive)) throw Error('Invalid release')
  return `${paths}
D=$base/releases/${id}
trap 'rm -f ${archive}' EXIT
mkdir "$D"
tar -xzf ${archive} -C "$D" --no-same-owner
cd "$D/server"
npm install --omit=dev --no-audit --no-fund
chmod -R a+rX "$D"
healthy() {
  curl -fsS -m 5 http://127.0.0.1:41112/ | grep -F 'js/app.js' >/dev/null &&
  curl -fsS -m 5 http://127.0.0.1:41112/api/models | node -e 'const data=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(!Array.isArray(data.items))process.exit(1)'
}
if switch_to "$D"; then
  for i in $(seq 1 25); do
    if systemctl is-active --quiet selora && healthy 2>/dev/null; then
      if [ -n "$old" ]; then ln -sfnT "$old" "$previous"; fi
      echo "healthy ${id}"
      # 只轮换本脚本的时间戳目录，保留最近三版、当前版和回退版。
      for dir in $(ls -1d "$base"/releases/* | sort | head -n -3); do
        if [[ "$dir" =~ ^/opt/selora/releases/[0-9]{14}$ && "$dir" != "$D" && "$dir" != "$old" && ! -L "$dir" ]]; then rm -r -- "$dir"; fi
      done
      exit 0
    fi
    sleep 2
  done
fi
if [ -n "$old" ]; then
  switch_to "$old"
  echo "restored $old"
else
  systemctl stop selora
  unlink "$current"
fi
echo "release ${id} failed" >&2
exit 1`
}

export const rollbackScript = `${paths}
target=$(readlink -e "$previous" || true)
if [ -z "$target" ]; then
  for dir in "$base"/releases/*; do
    if [[ "$dir" =~ ^/opt/selora/releases/[0-9]{14}$ && "$dir" < "$old" && -f "$dir/server/index.mjs" ]]; then target=$dir; fi
  done
fi
[[ "$target" =~ ^/opt/selora/releases/[0-9]{14}$ && "$target" != "$old" && -f "$target/server/index.mjs" ]] || { echo "no previous release" >&2; exit 1; }
switch_to "$target"
ln -sfnT "$old" "$previous"
echo "$target"`

export const statusScript = `readlink /opt/selora/current
systemctl is-active selora
for page in / /api/models; do curl -sS -o /dev/null -m 5 -w "$page HTTP %{http_code}\\n" "http://127.0.0.1:41112$page"; done
free -m | sed -n 2p
df -h / | tail -1
du -sh /var/lib/selora`
