# 普通 TDX VM 与单卡 H100 操作单

本文仅供获准后执行。当前没有租机、连机、安装、构建或发布。所有 VM 操作都会消耗已经开始计费的租期。先确认到期、续费和释放规则。外部连接、改域名、公开服务、上传模型和退租删盘分别确认。默认使用 A，B 仅用于 VM 没有公网 443 的情况。

**信任边界** — 本方案没有 dstack、KMS 或应用层度量。运营方有 root，能读取密钥、模型和推理内容，也能更换软件。固定启动寄存器和显卡 UEID 无法证明运行的是哪份镜像、GPU 与 CPU 的物理归属或每次推理的位置。没有启动期 RIM 和 OCSP 核验。浏览器仍须验证每次挑战、Intel 和 NVIDIA 证据，详见 [attestation.md](attestation.md)。不要在这台机器上放需要运营方不可见的模型。三把钥匙与密文同盘，释放即失去该身份和数据。完整丢盘无法从机器公钥或出生证恢复。

## 1. 拿到 SSH 后先探测，暂不改系统

以下本地命令从 `pad/machine` 在 Linux amd64 或 WSL 的 Bash 执行，需要 Node 24.13+、jq、Docker Engine 和 BuildKit。预先把订单里的主机、端口、`ubuntu` 用户配置为 SSH 别名 `gpu1`，从独立可信渠道核对主机密钥指纹并登记到 known_hosts，使用专用管理凭据。不开 agent 转发，不在命令里写密钥。不使用云端构建器。所有传入脚本用 UTF-8、LF。探测结果含 CPU 证书、UEID 和网络信息，保存在私有目录。

```bash
set -euo pipefail
umask 077
WORK=$(mktemp -d)
BASE=https://gpu1.seloradark.com
SITE=https://seloradark.com
ssh -o StrictHostKeyChecking=yes gpu1 'id; sudo -n true'
scp tools/vm-probe.sh gpu1:./
ssh gpu1 'sudo -n bash vm-probe.sh "$HOME/probe-01"'
scp -r gpu1:probe-01 "$WORK/"
if ! node tools/vm-check-evidence.mjs "$WORK/probe-01"; then
  printf '%s\n' 'Stop and review the missing or failed checks before proceeding.'
fi
```

以上步骤会连接 VM，最后一步从本机访问 Phala PCCS 获取 Intel 签名材料，含 FMSPC 查询。探测只用固定挑战，不能用作正式登记。先核对[平台说明](https://docs.voltagegpu.com/pods/confidential-vm/verify)、订单和实测。

| 观察 | 决定 |
| --- | --- |
| TCB、证书、签名或调试检查失败 | 停止。区分临时 PCCS 网络故障、时钟错误和实际非 UpToDate。后者请供应方更新底层固件或换机，重新核验所有基线，不放宽校验。 |
| 无 configfs-tsm 或无法读取 v4 报告 | 先查 `findmnt -T /sys/kernel/config`、`ls -ld /sys/kernel/config/tsm/report`、`uname -r`。请供应方确认 TDX guest 驱动、configfs 挂载和 quote 服务。普通目录、挂整棵 /sys 或改用特权容器都不能代替。修复、换镜像或重启后重新探测。 |
| 设备或模式 | 只接一张 H100 80 GB。`nvidia-smi conf-compute -q` 确认 CC ON，`-d` 确认 DevTools OFF。多卡、PPCIe、缺字段或无法采证均停止。若只差 Ready，按厂商要求先审验证据和安全策略，经批准才由 VM 管理员运行 `sudo nvidia-smi conf-compute -srs 1` 并重查，脚本不代设。 |
| 缺 nvattest | 首轮仅此项缺失、CPU 和显卡模式无误时，获准后可进第 2 步安装再探测。若装不上，核对 Ubuntu 24.04 amd64、包摘要、签名仓库和依赖。在可信环境取得相同摘要的官方 deb 后可离线传入补装。仍采不到或格式不兼容则暂停，不能用旧样本代替。 |
| 无公网 443 | VM 内端口清单不能证明公网可达。核对平台端口映射和安全组，允许外部测试后实测 TCP 443 及 TLS。无法入站时采用 B，需能从 VM 出站到网站 SSH。 |
| 资源 | cgroup v2，宿主给 96 GiB 主容器、256 MiB 报告容器及系统留足 RAM。主容器 /dev/shm 94 GiB，单文件上限 32 GiB，显存预算取空闲减 4 GiB 与 72 GiB 的较小值。数据预留 100 GiB，另留系统、镜像与文件余量。按需另设文件系统硬配额。 |

## 2. 私有构建和 VM 初始化

本机经公网读取上游官方镜像、llama.cpp 制品、Ubuntu 包索引和 NVIDIA 包。可在开始计费前做。保留原 Dockerfile 的 `build` 阶段及测试，把 [Dockerfile.vm](Dockerfile.vm) 作为最后一段拼接，以 Ubuntu 24.04 作为运行层，勿单独运行该片段。镜像使用已固定的 Node、CUDA 12.8 版 llama.cpp b13805、cuBLAS 和 CUDA runtime。Ubuntu 运行时补齐 libgomp、OpenSSL、libstdc++、prlimit 与 nvattest/libnvat 的库依赖。驱动、libcuda、NVML 和 nvidia-smi 由 VM 与 NVIDIA Container Toolkit 提供。未在运行层复制 Debian 动态库或安装内核驱动。

```bash
TAG=selora-machine:vm42-$(date -u +%Y%m%d%H%M%S)
{ cat Dockerfile; printf '\n'; cat Dockerfile.vm; } |
  docker build --platform linux/amd64 --target vm -t "$TAG" -f - .
ID=$(docker image inspect -f '{{.Id}}' "$TAG")
printf '%s %s\n' "$TAG" "$ID" >"$WORK/image.txt"
docker run --rm --network none "$TAG" dpkg-query -W >"$WORK/packages.txt"
```

基础镜像参见 [Ubuntu 官方镜像清单](https://github.com/docker-library/repo-info/blob/master/repos/ubuntu/remote/24.04.md)。[NVIDIA 包索引](https://developer.download.nvidia.com/compute/cuda/repos/ubuntu2404/x86_64/)中选用 `1.2.2.1780962352-1`，宿主和镜像均校验两份 SHA-256。[nvattest CLI](https://docs.nvidia.com/attestation/nv-attestation-sdk-cpp/1.2.2/sdk-cli/command-reference.html) 在 CC 模式用 NVML，只采集证据，不调用 NRAS。Ubuntu 依赖跟随签名仓库，重复构建无法保证镜像 ID 一致。保存当次 ID、软件包清单和已审核的源文件，用同一镜像传输和回滚。

以下由本机发起，连接 VM 并改动系统。只在全新、专用、无其他工作负载的 Ubuntu 24.04 上执行。先检查 `df -h`、`free -h`、`swapon --show`，有在用的交换空间时先确认内存余量。脚本关交换、禁 core dump、禁 APT 定时升级，安装或核查 [Docker](https://docs.docker.com/engine/install/ubuntu/) 与 [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)，重启 Docker，创建空数据目录。不会安装驱动或对公网开放服务。已有包冲突、仓库密钥轮换、固定版本撤下时停下核对来源和版本，勿跳过校验或强删已有包。定期人工安排安全更新，内核、驱动、硬件或启动配置变更后重新探测和登记。

```bash
scp tools/vm-setup.sh docker-compose.vm.yml gpu1:./
ssh gpu1 'sudo -n bash vm-setup.sh'
ssh gpu1 'sudo -n bash vm-probe.sh "$HOME/probe-02"'
scp -r gpu1:probe-02 "$WORK/"
node tools/vm-check-evidence.mjs "$WORK/probe-02" | tee "$WORK/check-02.txt"
VM_HASH=$(sed -n 's/^vmHash=//p' "$WORK/check-02.txt")
GPU_UEID=$(sed -n 's/^ueid=//p' "$WORK/check-02.txt")
[[ $VM_HASH =~ ^[a-f0-9]{64}$ && $GPU_UEID =~ ^[1-9][0-9]*$ ]]
```

复核新的 TCB 为 UpToDate，确认首轮与本轮的 vmHash、可用 UEID、驱动和 VBIOS 一致。首次登记还需独立核准平台启动值与设备归属。没有独立参考时只能记录首次观察值，必须明确接受该信任边界，不能自动学入名单。

## 3. 传同一镜像，先只在回环验收

以下命令会写入 VM 镜像和配置并启动服务。`SITE` 是浏览器实际发请求的官网 origin，按环境核准，不含尾斜杠。`BASE` 仅用于访问机器。配置无秘密。镜像不经公开仓库，不要通过普通 PowerShell 文本管道传二进制。

```bash
docker image save "$TAG" | ssh gpu1 'sudo -n docker image load'
test "$ID" = "$(ssh gpu1 "sudo -n docker image inspect -f '{{.Id}}' '$TAG'")"
printf 'SELORA_IMAGE=%s\nCORS_ORIGIN=%s\n' "$TAG" "$SITE" |
  ssh gpu1 'umask 077; cat >vm.env'
ssh gpu1 'sudo -n docker compose --env-file vm.env -f docker-compose.vm.yml config --quiet'
ssh gpu1 'sudo -n docker compose --env-file vm.env -f docker-compose.vm.yml up -d --pull never --wait --wait-timeout 480'
ssh gpu1 'curl -fsS http://127.0.0.1:41240/health'
ssh gpu1 'curl -fsS http://127.0.0.1:41240/status' >"$WORK/status.json"
PUBLIC_KEY=$(jq -er 'select(.device=="cuda" and .vramBudget>0 and .maxBytes>0) | .machine' "$WORK/status.json")
```

[Compose](docker-compose.vm.yml) 仅主容器访问数据和第 0 张 GPU，驱动功能限 `compute,utility`。`1000:1000` 运行主服务。宿主数据目录为 `/var/lib/selora-vm/data`，权限 0700，上层目录 root 0700。首次必须为空，此后禁止重建或清空。独立 `quote` 容器使用同一镜像，UID 0、GID 1000、无网络、无 GPU、无数据目录。只把 configfs 的 report 子树读写挂到 `/run/tsm-report`，避免可写挂载 `/sys`。两个容器均保留默认 AppArmor/seccomp，去掉全部 capabilities，禁提权。仅二者共享 1 MiB 的 tmpfs 卷，主容器只读挂载。目录 0:1000 0750，socket 0:1000 0660，只接受 64 字节 report_data。使用不做 UID 重映射的 rootful Docker，不向应用提供 Docker socket、`/dev/tdx_guest` 或 dstack socket。

在 VM 上核查以下命令。报告容器应仅有报告挂载与 socket，主程序应能以 UID 1000 完成查询。若缺权限，先查设备节点、驱动、运行时注入和 AppArmor 拒绝记录。仅在确认需要时，将确切设备组的 GID 加到主容器的 `group_add`，不要提升主服务为 root、修改全局设备权限或关闭隔离。服务关闭容器日志，自检失败时在诊断窗口读取本机 `/health` 的 503 正文。无法启动时先核对完整环境，再手动检查相同服务中的工具。

```bash
vmcompose() { sudo docker compose --env-file vm.env -f docker-compose.vm.yml "$@"; }
vmcompose ps
vmcompose exec -T quote sh -ec 'id; stat -c "%u %g %a" /run/selora-tdx /run/selora-tdx/quote.sock; stat -f -c %T /run/tsm-report'
vmcompose exec -T machine sh -ec 'id; command -v nvidia-smi; nvattest version; nvidia-smi conf-compute -q; nvidia-smi conf-compute -f; nvidia-smi conf-compute -d; /opt/cuda/llama-server --list-devices'
vmcompose exec -T machine node --input-type=module -e 'import {collectGpu} from "./vm-gpu.mjs"; import {randomBytes} from "node:crypto"; await collectGpu(randomBytes(32).toString("hex"))'
curl -sS http://127.0.0.1:41240/health
```

## 4. 入口二选一

两种方式都在公开域名 `gpu1.seloradark.com` 终止 HTTPS，会触发 DNS 变更、ACME 申请和证书透明度记录。先核对 A/AAAA、CAA、主机名及防火墙，并确认允许开放真实接口。CORS 不阻止非浏览器访问，开放会允许外部请求上传、查询和推理。验收阶段另用受控访问策略。不要开放 41240、工作进程端口或隧道监听端口。

### A · VM 直连，默认

把 DNS 指向 VM 的实际公网地址，确认公网 TCP 443 直达 VM 443，不能被 CDN 或其他代理截断 TLS-ALPN-01。允许 ACME 所需的出站连接。新机器专用 [Caddyfile.vm](Caddyfile.vm) 只做 TLS 挑战，不依赖 80 入站。以下从本机执行，要求没有已有 Web 服务或定制配置。先装并验证，再启用。

```bash
scp Caddyfile.vm gpu1:./
ssh gpu1 'sudo -n apt-get install -y --no-install-recommends caddy'
ssh gpu1 'sudo -n caddy validate --config Caddyfile.vm --adapter caddyfile'
ssh gpu1 'sudo -n install -m 0644 Caddyfile.vm /etc/caddy/Caddyfile'
ssh gpu1 'sudo -n systemctl enable --now caddy && sudo -n systemctl reload caddy'
```

### B · VM 主动建立反向 SSH 隧道

DNS 指向网站服务器。网站机的 HTTPS 代理解密后转发给本站回环 `127.0.0.1:51240`，SSH 再送到 VM 回环 `127.0.0.1:41240`。网站管理员能看到 HTTP 明文、聊天、元数据及加密上传块。隧道保护传输，不能限制网站机读取这些内容。网站代理、监控、CDN 和错误追踪均须禁用请求体、凭据及内容日志。网站服务器上的其他本地用户也能访问回环，只在可信主机上部署。

先将 [服务单元](tools/selora-tunnel.service) 放到 VM 上，将 [sshd 限制](tools/sshd-gpu1.conf) 与 [nginx 独立站点](tools/nginx-gpu1.conf) 送到网站管理员的审阅目录。以下假设网站机为 Ubuntu，使用仓库部署模板中的 nginx 和 Certbot，SSH 端口 22。VM 上建立专用密钥，私钥不离 VM。`verified_known_hosts` 是管理员已通过独立渠道核验、包含网站 SSH 主机名和完整主机公钥的文件。

```bash
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin selora-tunnel
sudo install -d -m 0750 -o root -g selora-tunnel /etc/selora-tunnel
sudo ssh-keygen -q -t ed25519 -N '' -f /etc/selora-tunnel/id_ed25519
sudo chown selora-tunnel:selora-tunnel /etc/selora-tunnel/id_ed25519
sudo install -m 0644 verified_known_hosts /etc/selora-tunnel/known_hosts
sudo cat /etc/selora-tunnel/id_ed25519.pub
```

只把最后一行公钥存到网站机 `gpu1.pub`。在网站机执行下列命令。先保留已有管理连接和备份，核查无重复用户、无其他 Match 规则冲突、51240 空闲，再将专用 Match 段追加一次到 sshd_config 末尾。禁止用整个片段覆盖主配置。校验未通过不得 reload，先通过保留连接恢复。

```bash
sudo useradd --system --user-group --create-home --home-dir /var/lib/selora-gpu1 --shell /usr/sbin/nologin selora-gpu1
sudo install -d -m 0700 -o selora-gpu1 -g selora-gpu1 /var/lib/selora-gpu1/.ssh
ssh-keygen -lf gpu1.pub
{ printf 'restrict,port-forwarding,permitlisten="127.0.0.1:51240" '; cat gpu1.pub; } |
  sudo tee /var/lib/selora-gpu1/.ssh/authorized_keys >/dev/null
sudo cp -n /etc/ssh/sshd_config /etc/ssh/sshd_config.before-gpu1
{ printf '\n'; cat sshd-gpu1.conf; } | sudo tee -a /etc/ssh/sshd_config >/dev/null
sudo sshd -t
sudo sshd -T -C user=selora-gpu1,addr=127.0.0.1,host=localhost |
  grep -E '^(gatewayports|maxsessions|permitlisten|allowtcpforwarding|authenticationmethods) '
sudo systemctl reload ssh
```

核对 [OpenSSH](https://man.openbsd.org/sshd_config) 的有效设置为 publickey、remote、127.0.0.1:51240、GatewayPorts no、MaxSessions 0，并用第二个管理连接验证正常登录。回 VM 将服务单元中唯一的 `REPLACE_WITH_VERIFIED_SSH_HOST` 换成已核验网站 SSH 主机名，禁止关闭主机密钥检查。

```bash
sudo install -m 0644 selora-tunnel.service /etc/systemd/system/selora-tunnel.service
sudo systemd-analyze verify /etc/systemd/system/selora-tunnel.service
sudo systemctl daemon-reload
sudo systemctl enable --now selora-tunnel.service
```

网站机先验转发。现有主站模板只有 256 KiB 请求体和 60 秒超时，不能直接套用。独立站点首次签证书需要网站机开放 80 和 443，以下按仅 IPv4 的 A 记录操作。已有同名配置、通配站点、证书、AAAA 或其他代理时先停下核对。每次修改后先校验再重载，签发要明确授权，核对 Certbot 报告的路径与下方配置匹配，复核自动续期及续期后重载。

```bash
set -euo pipefail
sudo ss -lnt 'sport = :51240'
curl -fsS http://127.0.0.1:51240/health
conf=/etc/nginx/sites-available/selora-gpu1
sudo test ! -e "$conf"
sudo test ! -e /etc/nginx/sites-enabled/selora-gpu1
sudo install -d -m 0755 /var/www/selora-gpu1
sed '/^# HTTPS/,$d' nginx-gpu1.conf | sudo tee "$conf" >/dev/null
sudo ln -s "$conf" /etc/nginx/sites-enabled/selora-gpu1
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/selora-gpu1 -d gpu1.seloradark.com
sudo install -m 0644 nginx-gpu1.conf "$conf"
sudo nginx -t && sudo systemctl reload nginx
```

若现场已使用 Caddy，改用 [Caddy 站点片段](Caddyfile.tunnel)，只选一种代理。

```bash
sudo ss -lnt 'sport = :51240'
curl -fsS http://127.0.0.1:51240/health
sudo install -m 0644 Caddyfile.tunnel /etc/caddy/gpu1.caddy
printf '\nimport /etc/caddy/gpu1.caddy\n' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

注意 [NVIDIA 的 systemd 限制](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)。安装软件或重载 systemd 后应立即复查容器 GPU，设备访问丢失时先停流量，在保留数据目录的前提下重建受影响的容器并重新核验。

## 5. 真实挑战和登记

从本机执行，连接已核准的 HTTPS 机器和 PCCS。两个 Caddy 配置保留路径、查询串、Content-Length、OPTIONS、回执和机器 CORS 响应。请求体最大 4,194,332 字节，等于 4 MiB 加 28 字节。JSON 在机器内另限 32 KiB。代理等上游响应头 360 秒，浏览器证明请求 330 秒。[Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 自动即时刷新 text/event-stream，保留断开取消行为。不要再套缓存、缓冲、请求体转换或更短的代理超时。机器按 TCP 来源限流，代理后的用户共享额度。

```bash
curl -fsS "$BASE/health" | jq -e '.ok == true'
curl -fsS "$BASE/status" | jq -e --arg key "$PUBLIC_KEY" '.machine==$key and .device=="cuda" and .vramBudget>0'
curl -isS -X OPTIONS "$BASE/upload/start" -H "Origin: $SITE" \
  -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: Content-Type'
node tools/vm-policy.mjs --address "$BASE" --vm-hash "$VM_HASH" --gpu-ueid "$GPU_UEID" \
  --key "$PUBLIC_KEY" >"$WORK/gpu1.json"
jq -e '.platform=="tdx-vm" and .gpu=="nvidia" and .mint==null' "$WORK/gpu1.json"
```

预检应为 204，Allow-Origin 精确匹配 SITE，允许 GET、POST、OPTIONS、Content-Type、Authorization，Expose-Headers 含 X-Selora-Receipt。登记输入须为经过两次独立挑战验证的单项，不得从目标 HTTPS 自行学习公钥或基线。UEID 将由名单公开，可长期关联同一台设备。注册前确认允许披露。

**当前无法直接登记。** 现有后端 `registry()` 要求 composeHash，`deploy/machines.mjs` 限定 Phala 域名和 dstack 字段。后续需按 platform 校验、存储并完整透传 `publicKey,address,platform,vmHash,gpu,gpuUeid,mint`，禁止替 VM 填假的 dstack 字段。网站更新验证包及策略传递、CSP 放行机器和 PCCS，标注运营方 root、无应用度量、无 KMS 等边界。站点与远程机器的 mint 映射要另行同步。以下仅在完成配套改造后用于预发布审阅。先将原名单完整导出为私有 `previous.json`，保留 CPU 机器与原有策略。遇同地址或同公钥停止，不覆盖。

```bash
jq -e --slurpfile vm "$WORK/gpu1.json" '
  if type=="array" and all(.[]; .address!=$vm[0].address and .publicKey!=$vm[0].publicKey)
  then . + $vm else error("Invalid list or duplicate machine") end' \
  "$WORK/previous.json" >"$WORK/next.json"
node --input-type=module - "$WORK/next.json" <<'JS'
import { readFileSync } from 'node:fs'
import { registry } from '../server/fleet.mjs'
const list = JSON.parse(readFileSync(process.argv[2])), actual = registry(list)
if (list.length !== actual.length || list.some((row,i) => Object.keys(row).some(k=>row[k]!==actual[i][k])))
  throw Error('Machine policy changed.')
JS
MACHINES_JSON=$(jq -ce . "$WORK/next.json")
export MACHINES_JSON
export MACHINES_LIVE=0
```

把上面两项交给经批准的原进程管理器更新并重启，勿另开自动租机流程。实际网站环境与计费配置要单独复核。先用受控预发布站点作为 SITE，若站点不同需同步改 VM 的 CORS_ORIGIN 并重建主容器。

```bash
curl -fsS "$SITE/api/machines" | jq -e --slurpfile vm "$WORK/gpu1.json" 'any(.items[]; contains($vm[0]))'
```

在真实站点 Chrome 中核实生产包对两次不同挑战都完成硬件验证，篡改 vmHash、UEID、平台或挑战均失败。经授权再测实际 4 MiB 上传、续传、签收、普通聊天回执、SSE、取消及重启恢复，参考[上真机第六节](上真机.md)，切勿照搬里面的 dstack 策略。任何一项失败先停止新流量，恢复上一份配置并保留原盘。退租前确认已迁走服务、撤销隧道公钥、清理 DNS 并另获释放授权，禁止将私钥或未脱敏的探测目录打包进镜像或公开资料。
