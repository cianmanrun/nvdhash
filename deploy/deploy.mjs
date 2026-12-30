// node deploy/deploy.mjs <目标文件> plan|setup|release|nginx|env KEY=VALUE|cert|rollback|status
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { describe, releaseFiles, writeFiles } from './package.mjs'
import { validateTarget, envScript, nginxPath, nginxScript, mergeNginx, releaseScript, rollbackScript, statusScript } from './remote.mjs'

function run(cmd, args, opt = {}) {
  const r = spawnSync(cmd, args, { encoding:'utf8', windowsHide:true, maxBuffer:1<<26, ...opt })
  if (r.error) throw r.error
  if (r.status !== 0) throw Error(cmd + ': ' + (r.stdout + r.stderr).slice(-1500))
  return r.stdout
}

const [file, step, ...args] = process.argv.slice(2)
if (!file || !['plan','setup','release','cert','rollback','status','nginx','env'].includes(step) || args.length !== (step==='env'?1:0))
  throw Error('Usage: node deploy/deploy.mjs <target> plan|setup|release|cert|rollback|status|nginx|env KEY=VALUE')

if (step === 'plan') {
  // 在读取目标文件、密钥路径和初始化 SSH 之前结束。
  describe(await releaseFiles(), true)
} else {
  const t = JSON.parse(fs.readFileSync(file,'utf8'))
  validateTarget(t)
  const opt = ['-i',path.resolve(path.dirname(file),t.key),'-o','BatchMode=yes','-o','ConnectTimeout=15']
  const ssh = script => run('ssh',[...opt,t.host,'sudo -n bash -s'],{input:'set -eo pipefail\n' + script + '\n'})
  const read = name => fs.readFileSync(path.join(import.meta.dirname,name),'utf8').replaceAll('\r\n','\n').replaceAll('__DOMAIN__',t.domain).trimEnd()
  if (step === 'release') {
    const data = await releaseFiles(), id = new Date().toISOString().replace(/\D/g,'').slice(0,14)
    const name = 'selora-' + randomBytes(16).toString('hex') + '.tgz', remote = '/tmp/' + name
    const script = releaseScript(id, remote)
    const stage = fs.mkdtempDisposableSync(path.join(import.meta.dirname,'.stage-'))
    try {
      writeFiles(path.join(stage.path,'payload'), data)
      run('tar',['-czf',name,'-C','payload','server','app'],{cwd:stage.path})
      describe(data)
      console.log('tgz',fs.statSync(path.join(stage.path,name)).size,'B')
      run('scp',[...opt,name,t.host + ':' + remote],{cwd:stage.path})
    } finally { stage.remove() }
    console.log(ssh(script))
  } else if (step === 'env') console.log(ssh(envScript(args[0],t.domain)))
  else if (step === 'nginx') {
    const old = ssh('cat ' + nginxPath)
    console.log(ssh(nginxScript(mergeNginx(old,read('nginx.conf')))))
  } else if (step === 'rollback') console.log(ssh(rollbackScript))
  else if (step === 'status') console.log(ssh(statusScript))
  else if (step === 'setup') console.log(ssh(`id selora >/dev/null 2>&1 || useradd --system --home /var/lib/selora --shell /usr/sbin/nologin selora
install -d -o selora -g selora -m 700 /var/lib/selora
install -d /opt/selora/releases /etc/selora
cat > /etc/systemd/system/selora.service <<'UNIT'
${read('selora.service')}
UNIT
if [ ! -f ${nginxPath} ]; then
cat > ${nginxPath} <<'NGINX'
${read('nginx.conf')}
NGINX
fi
ln -sf ${nginxPath} /etc/nginx/sites-enabled/selora
nginx -t
systemctl daemon-reload
systemctl enable selora nginx
systemctl reload nginx
echo setup ok`))
  else if (step === 'cert') console.log(ssh(`certbot --nginx -d ${t.domain} -d www.${t.domain} --non-interactive --agree-tos --register-unsafely-without-email --redirect 2>&1 | tail -8
grep -q "http2 on" ${nginxPath} || sed -i '0,/server_tokens off;/s//server_tokens off;\\n  http2 on;/' ${nginxPath}
nginx -t
systemctl reload nginx`))
}
