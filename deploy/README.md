# Selora 网站发布

从项目根目录运行。下文的 `$target` 是本机已有的部署目标 JSON 路径，含 `host`、`domain` 和相对该文件的 `key` 路径。只有 `plan` 完全在本地执行，它忽略目标路径，不读取目标、SSH 密钥或服务器配置。其他子命令仅在获准操作服务器时执行，使用 SSH、非交互 sudo 和 Bash。

## 本地核对

```powershell
node deploy/deploy.mjs '<目标文件>' plan
node app-test/release.mjs
node app-test/deploy.test.mjs
```

构建机使用 Node 24.13 或 26.13、tar、已有的 `pad/launch/node_modules`（含 esbuild）和 `server/node_modules`。可将另一份 Node 可执行文件的路径作为 `release.mjs` 的参数，一次构建、两次验收。该测试仅用回环地址和临时目录。部署脚本的本地测试使用 Git Bash 和替身命令。

`plan` 和 `release` 共用 `package.mjs`。清单包含指定的网页模块、样式、字体、图片和浏览器 vendor，服务端只传 `server/index.mjs`、`package.json`、`package-lock.json`。ESM 已内联 pad/server、pad/launch、pad/config.json、wire 和运行所需的 JS 依赖，保留 Node 内置模块与 sharp 外部引用。网站的 `/config.js` 由后端生成。正式包不包含测试、草稿账户与数据、本机配置、额外的草稿头像、旧交易池、模拟器、机器服务、模型、数据库、密钥或 node_modules。更改 pad 配置或依赖后重新构建。更新浏览器模块时同时核对发布清单。

## 环境变量

“现在”依据任务提供的 `/etc/selora/env` 状态和仓库里的 `selora.service` 模板填写。未连接服务器核查。环境文件目前仅有 RPC_URL，优先于 unit 的 Environment。仅将公开站点信息注入网页。

| 变量 | 含义 | 现在 | 缺失或关闭时 |
|---|---|---|---|
| `RPC_URL` | Solana RPC，可能含密钥 | 环境文件已有，未核验可用性 | 不索引，内存空表，可浏览和离线估费 |
| `PLATFORM_WALLET` | 平台收款公钥 | 无，等用户给地址 | 兼容 `PLATFORM` 和内联 platformWallet。都空时内存空表，不准备真实发行 |
| `PLATFORM` | 旧版收款公钥别名 | 无 | 使用主变量或内联配置 |
| `PUBLIC_ORIGIN` | 元数据、图片和后台签名使用的 HTTPS 根地址，须与打开后台的站点同源 | 环境文件无 | 回退 `SITE_ORIGIN`，再缺就用回环地址，不能据此正式发行 |
| `SITE_ORIGIN` | 上述旧变量 | unit 模板用 https 站点域名 | 优先用 `PUBLIC_ORIGIN` |
| `DATA_DIR` | 索引、发行记录、图片、密封恢复材料和别名的持久目录 | 模板为 `/var/lib/selora` | 代码默认相对路径 `pad/server/data`，正式 unit 的只读目录不适用。离线模式用内存库 |
| `TRUST_PROXY` | 是否使用反代写入的客户端 IP 限速 | 模板为 `1` | 默认为关，只认直连地址，反代用户会共享限额 |
| `HOST`、`PORT` | Node 监听地址与端口 | 模板为 `127.0.0.1`、`41112` | 网站默认相同，须与 nginx 上游一致 |
| `NODE_ENV` | 依赖库运行模式 | 模板为 `production` | 不影响网站强制 `draft:false` |
| `RPC_TIMEOUT_MS` | 单个 RPC 请求超时，毫秒 | 无 | 默认 9000 |
| `SOL_USD_POOL` | 经核实的 DAMM v2 SOL/USDC 参考池公钥 | 无 | 未提供其他报价时美元字段留空。配置池后每 30 秒取一次，90 秒过期 |
| `SOL_USD` | 固定测试汇率 | 无 | 线上保持空，避免展示模拟汇率 |
| `MACHINES_JSON` | 公开机器数组。dstack 沿用 publicKey、HTTPS address、composeHash、appId、bootHash，可选 mint。tdx-vm 仅用 publicKey、独立 HTTPS address、platform、vmHash、gpu、gpuUeid、mint，七项必填 | 以现场名单为准 | 名单为空。发行在核对机器时停下，模型无法在线问答。更新后重启并刷新网页以更新 CSP |
| `MINTS_FILE` | mint 到模型指纹的映射文件 | 无 | 默认 `DATA_DIR/mints.json`，远端机器需要同步映射 |
| `MACHINE_PROVIDER` | 云机服务商 | 无 | 内联配置默认 `phala`，正式包不带 local 模拟器 |
| `MACHINES_LIVE` | 自动云机调度开关，可能产生费用 | 无 | 默认关闭。使用事先登记的机器不要求自动租机 |
| `PHALA_API_KEY` | 云服务凭据 | 无 | 无法调用受权的云机操作 |
| `PHALA_COMPOSE`、`PHALA_GPU_COMPOSE` | CPU 或 GPU 建机配置 | 无 | 对应自动创建不可用 |
| `PHALA_H100_TYPE`、`PHALA_H200_TYPE` | GPU 实例规格 | 无 | 不能自动创建对应 GPU 实例 |
| `PHALA_MACHINE_PORT` | 指定机器公开服务端口 | 无 | 沿用提供方适配器默认选择 |
| `MIGRATION_PAYER` | 可选的外部迁移队列付款公钥 | 无 | 队列回退至平台公钥。网页迁移由实际连接的钱包付款，独立于队列 |
| `CA` | 顶栏所示平台代币地址 | 无 | 不显示 CA。SELX 是首个模型币，不代填平台 CA |
| `KIT` | 公开工具包的 HTTPS 链接 | 无 | 不注入工具包地址 |
| `AUDITED` | 站点审计标记 | 无 | 默认 false |
| `KEY_FILE` | 旧站回执密钥路径 | 原 unit 模板有路径 | 新入口不使用，无需上传密钥 |
| `LOCAL_MACHINE_URL`、`LOCAL_MACHINE_ENTRY`、`SELORA_SIM_SOCKET`、`SELORA_DEDICATED_SIM_SOCKET`、`LLAMA_SERVER` | 仅源码演练使用 | 无 | 正式包不启动本机模拟器，保持空 |

网站和发行服务从 `pad/config.json` 读取同一套费率。正式 `/config.js` 仅输出已启用的展示项，忽略旧的 `FEES`。修改配置后先运行 `node app-test/pad/wallet-build.mjs` 更新草稿费率与钱包模块，再验收正式包。预付按机器签收的字节数进位，不能用表单估算值替代。持久化并分别安全备份 `DATA_DIR/pad.sqlite`（一致性快照含 WAL）和 `DATA_DIR/.launch-recovery-key`，避免重启后无法恢复已付第一笔的发行。

交易页在曲线满额后提供迁移。RPC 要支持 `simulateTransaction`，返回交易前后余额或同槽核对所需的账户余额。请在签名前核对钱包实付金额，未确认时先查交易签名和池状态。SQLite 启动时自动添加 `prepared_messages.migrationHeight` 和 `migration_attempts`。外部队列仍可独立使用，网站无需接入任何付款私钥。

平台钱包与创作者钱包分开。平台地址连接后，从钱包窗口进入 `/admin`。需支持 Wallet Standard 的消息签名和交易签名。后台首次读取要求签一条含站点、平台公钥、随机数和有效期的消息，服务器保留 15 分钟的挑战，重启后需重新确认。反代须透传 `Authorization`，避免记录该请求头。领取按模型逐笔签交易，算力入账以索引核实的流水为准。

`env KEY=VALUE` 每次处理一个值。白名单仅含 `PUBLIC_ORIGIN`（目标域名或 www，必须为 HTTPS，不带路径和尾斜线）、`DATA_DIR=/var/lib/selora`（unit 唯一可写数据根）、`TRUST_PROXY=0|1`、`PLATFORM_WALLET` 与 `SOL_USD_POOL`（Base58 解码成 32 字节，拒绝全零）。公钥校验只确认格式，需另外核准收款人和池身份。RPC、密钥、JSON、付费开关等不接收命令行传值。新增机密或复杂配置由获授权的运维方直接维护权限为 0600 的环境文件。

## 已装好服务和证书的主机

```powershell
$target = '<目标文件>'
node deploy/deploy.mjs $target plan
node deploy/deploy.mjs $target status
node deploy/deploy.mjs $target env "PUBLIC_ORIGIN=https://$((Get-Content -Raw -LiteralPath $target | ConvertFrom-Json).domain)"
node deploy/deploy.mjs $target env DATA_DIR=/var/lib/selora
node deploy/deploy.mjs $target env TRUST_PROXY=1
node deploy/deploy.mjs $target nginx
node deploy/deploy.mjs $target release
node deploy/deploy.mjs $target status
```

- 首次 status 查看旧版位置、服务、两个 HTTP 状态、内存和磁盘。旧站可能还没有 `/api/models`。第二次应两项均为 200。
- env 将原文件备份为 `/etc/selora/env.bak.XXXXXXXX`，原子替换对应键，保留其他项且不打印内容。记录每步输出的备份路径。配置在下次服务重启生效。
- nginx 只更新现有站点的代理段，保留 Certbot 设置的监听、证书和重定向。旧版只识别已知模板，陌生布局会停止。备份在 `/etc/nginx/sites-available/selora.bak.XXXXXXXX`。先检测后重载，检测或重载失败自动恢复。两个 prepare 的代理上限为 12m，其余 256k。应用仍独立校验请求大小和字段，版本更新只提交出生证。SSE 禁缓冲，站点保留限速。
- release 上传临时压缩包，解压到 `/opt/selora/releases/<UTC 时间>`，仅在新版 server 目录执行 `npm install --omit=dev --no-audit --no-fund` 安装 sharp 依赖。切换 current 并重启 selora，检查首页入口和 `/api/models` 的 items 数组，空数组有效。重启失败或 25 轮探测未通过恢复原链接并重启。首次无旧版则停止服务并撤销新链接。成功后维护 previous，轮换时间戳版本目录，保留最近三版以及当前版和前一可用版。
- 新主机另行授权后才需要 `setup` 创建用户、目录、unit 和初始 HTTP 站点。DNS 与 HTTP 正常后用 `cert` 申请或更新证书。现有主机更新不需要这两步。

## 首发前核对

- 同批更新服务端、网站及两个浏览器依赖包。参见[交易预算与兼容性](../pad/launch/priority.md)。旧页面不认识紧凑出生证，新版转发器会拒绝不含预算的旧买卖、迁移和领费请求。发布后刷新页面再构建交易。对已经广播或状态不明的请求先查原签名，禁止另开一单。保留原数据目录、元数据与恢复密钥。
- 核实平台收款钱包与创作者不同，`PUBLIC_ORIGIN` 为最终 HTTPS 域名。检查外网匿名 GET 和 HEAD 能取到真实的 `/m/<id>` 与对应封面，核对重定向、类型、长度、跨域头和内容。链接一经写入链上，须持续保留原域名和文件。
- 预登记机可保持 `MACHINES_LIVE=0`。自动调度与 [CPU 运维工具](../pad/machine/phala-api.md) 是两个入口。核准实际机型、预算及启动基线，验证远端 `MINTS_FILE` 同步或按 commitment 直达的推理链路。运维升级机器后须按[独立计算步骤](../pad/machine/boot-reference.md)重新验机。
- 普通 TDX VM 经独立授权后按[任务 43 的操作单](../设计/任务书/43-回执.md)登记。`node deploy/machines.mjs check <名单.json> <网站域名>` 只做本地格式检查。验机需用任务 42 的 `vm-policy.mjs` 匹配已核准的身份及启动值。`set` 覆盖整份名单，先备份并保留旧项，写后另行重启。
- 确认当前 Helius 额度和其他共用者。普通 RPC 的发送间隔由单个服务进程控制，多实例须合并计量。试发前重核快照和交易模拟，试发后按签名查 finalized、核对平台预付实收和索引。RPC、程序和域名核对细节见[任务 33 回执](../设计/任务书/33-回执.md)。

## 回退

代码用 `node deploy/deploy.mjs $target rollback` 切回 previous 并重启，再查 status。旧部署没有 previous 时选当前版本之前的时间戳目录。代码回滚不恢复环境、nginx 或数据库。

在获准维护的目标主机上，将以下备份路径换成本次命令报告的实际文件名。连续三次 env 一起撤销时取**第一次写入前**的备份。

```bash
sudo install -o root -g root -m 600 /etc/selora/env.bak.XXXXXXXX /etc/selora/env
sudo systemctl restart selora
sudo cp -p /etc/nginx/sites-available/selora.bak.XXXXXXXX /etc/nginx/sites-available/selora
sudo nginx -t && sudo systemctl reload nginx
```

启用索引前应确认数据目录备份。`pad.sqlite`、发行文件及 `.launch-recovery-key` 等材料只在服务端持久化，恢复时保持版本一致。不要用空库或另一把密钥覆盖已有待恢复记录。
