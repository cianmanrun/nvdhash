# Phala CPU 预演的部署清单与哈希

从 `pad/machine` 运行。以下命令只读本地文件。真正创建、确认费用与验证硬件见[预演操作单](预演.md)。[示例原文](tools/fixtures/app-compose.json)使用占位仓库 `ghcr.io/owner/selora-machine` 与名称 `selora-cpu`，只用于离线复算。**不可把示例摘要填进线上机器表。**

## 部署输入

[CPU 模板](docker-compose.phala.yml)固定 linux/amd64 OCI image manifest 的 SHA-256。唯一插值 `SELORA_REPOSITORY` 是完整的公开仓库路径，不含协议、标签、摘要、凭据。脚本直接替换它，无需向 Phala 传入环境变量。部署前核对仓库实际返回的 manifest 与两次本地构建的 digest。全零摘要不可部署。换仓库、名称、规格或镜像后重新渲染并审批。

| 参数 | 默认 | 备选 |
|---|---|---|
| CPU TDX 实例 | tdx.xlarge，8 vCPU / 16 GB | tdx.large，4 vCPU / 8 GB |
| 渲染参数 | `16` | `8` |
| 容器 CPU / llama.cpp 线程 | 8 / 8 | 4 / 4 |
| 内存上限 / 共享内存上限 | 13 / 11 GiB | 6 / 4 GiB |
| 持久数据盘 / 应用预留额度 | 40 GB / 24 GiB | 40 GB / 24 GiB |

线程栈的 soft / hard 为 2 / 8 MiB。WSL 原来的 8 MiB 默认栈在进程地址空间上限内触发过 libgomp 创建线程失败。保留 CPU 工作进程的 prlimit 和容器内存限制，缩小栈后任务 31 的本地两档均通过。该轮用的是旧上限。

**8 GB 档的 6 GiB 是估算。** 首台 16 GB 真机 `os.totalmem()` 为约 15,757,512,704 字节，即 14.675 GiB。按相同比例折半估算可见 7.338 GiB，容器配 6 GiB 约剩 1.34 GiB 给系统。再用固定开销估算，16 GB 十进制折合 14.901 GiB，实测少约 0.226 GiB。8 GB 折合 7.451 GiB，扣同样差额还剩 7.225 GiB，容器外约留 1.23 GiB。两种算法都不能保证另一台机器有同样余量。

另按[虚拟机启动配置](boot-reference.md)的二进制单位估算。若 16 GiB 到可见内存的整个差额 1.325 GiB 都是固定开销，8 GiB 仅剩约 6.675 GiB，给容器 6 GiB 后系统只有约 0.675 GiB 余量，7 GiB 就可能放不下。首次使用先核对整机实际限制，再决定是否下调。

服务另扣 2 GiB，模型预算 4 GiB。[推理代码](inference.mjs)按 `ceil(1.2 × 文件字节) + 768 MiB` 计，986,045,568 字节的 SeloraX 约需 1.852 GiB。[任务 31](../../设计/任务书/31-回执.md)的 4 核、旧 8 GiB 容器完整流程峰值 2,773.52 MiB，低于 6 GiB。这只支持单模型试验，未证明并发余量。首次使用 8 GB 真机仍需测系统可用内存、`memory.peak`、OOM、完整上传和重启后推理，保持自检开启。

- 创建请求使用 `disk_size:40`，见[磁盘单位](https://docs.phala.com/api-reference/cvms/stage-cvm-changes)。持久 ext4 数据盘内使用 `selora-machine-v1` 命名卷，挂载到 `/var/lib/selora`。24 GiB 是应用容量预算，余量留给镜像、容器运行时、日志及文件系统。卷上保存密封数据，另备份原始 GGUF、钱包恢复资料和签收记录。重启后复验两把公钥、出生证和推理。禁用[每次启动清盘](https://docs.phala.com/phala-cloud/cvm/ephemeral-data-disk)、Docker 清理、自动挂载附加盘与启动脚本。删机前必须确认恢复路径。
- 只使用审核过的 dstack 0.6.x 生产镜像，核验 Guest v1、KMS 根、app ID 与两个 epoch。核对整机可见内存、cgroup v2 的 `memory.max` 与容器预算、`/dev/shm` 容量、空交换列表和 core 上限 0。模板令 `memswap_limit` 等于 `mem_limit`，清单省略 `swap_size`，按 [dstack v0.6.9 默认值](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-types/src/lib.rs#L256-L275)为零。若真机不满足，先调整容量方案、重测并重算哈希，保留启动检查。另核对非 root 用户可访问 `/var/run/dstack.sock` 和数据卷。
- 应用只发布 TCP 41240，网关终止 TLS，公网 HTTPS 使用 443。按[官方入口说明](https://docs.phala.com/phala-cloud/getting-started/deploy-first-cvm)从 **CVM → Home → INGRESS** 或 `endpoints` 取实际地址，常见形式为 `https://<app-id>-41240.dstack-pha-<node>.phala.network`。不用另开公网直连映射。工作端口 41241–41248、测速端口 41249、SSH 均不开放。
- [网关策略](https://docs.phala.com/phala-cloud/networking/gateway-port-policy)仅列 8090、41240，关闭 PROXY protocol。8090 是系统 guest agent，在创建请求外层明确指定 `enabled_guest_agent_access:false`，再核对 **Networking → Dstack Guest Agent → Access → Phala Cloud**，禁止设为 Anyone。直接封掉 8090 会中断[平台读取证明](https://docs.phala.com/phala-cloud/networking/guest-agent-access)。`public_logs` 和 `public_sysinfo` 关闭，保留 TCB 证明信息。创建外层另设 `ssh_key_ids:[]`、`init_scripts:[]`、`env_keys:[]`，无 GPU。统一 OS 忽略 `prefer_dev`，还须从实机证明核对非调试状态。
- 浏览器来源限定为 `https://seloradark.com`。实测 OPTIONS、POST、4 MiB + 28 字节上传、SSE 无缓冲、长请求和 `X-Selora-Receipt` 可读，核对 CSP 及 PCCS 可达性。CORS 只约束浏览器跨域读取，无法限制其他 HTTP 客户端。公网入口还需独立评估访问控制和用量限制。

## 离线复算

先执行以下示例，最后两条输出应相同。正式创建前把仓库及名称换成实际批准值，用 `predict` 单独算出预期摘要，再对照 [phala.mjs](tools/phala.mjs) 的创建预览。需要查看整份 YAML 或紧凑 JSON 时，把 `predict` 换成 `yaml` 或 `example`。Windows PowerShell 5 的 `>` 会改变编码，禁止用它保存原文。

```powershell
node --test --test-isolation=none tools/test-compose-hash.mjs
node tools/compose-hash.mjs predict ghcr.io/owner/selora-machine selora-cpu 16
node tools/compose-hash.mjs hash ghcr.io/owner/selora-machine selora-cpu 16 tools/fixtures/app-compose.json
```

[哈希脚本](tools/compose-hash.mjs)遵循 [Phala JS SDK 的规范化代码](https://github.com/Phala-Network/phala-cloud/blob/33f3b195c8921567ff36c0b35be6ed93e99469e6/js/src/utils/get_compose_hash.ts)，核对过[后端生成的对照向量](https://github.com/Phala-Network/phala-cloud/blob/33f3b195c8921567ff36c0b35be6ed93e99469e6/test-vectors/app_compose_hash.json)。这里只支持 0.6.x 的 Docker Compose 部署。

1. 本地模板按 LF 渲染，保留 YAML 末尾的 LF。把完整文本作为 `docker_compose_file`，加入固定策略。使用字符串 `"3"` 作为 `manifest_version`，`init_script` 为空数组。按 SDK 去掉不适用的 `bash_script`、指定的空可选字段。保留显式传入的 `requirements.ephemeral_data_disk:false`。`POST /cvms` 的 `compose_file` 只发我方字段，发送 `tproxy_enabled` 会收到 422、ERR-03-041。平台回填三项，更新需发包含这三项的完整清单。
2. 对象键递归按字典序排列，数组次序不变。JSON 使用紧凑分隔符，非 ASCII 字符直接用 UTF-8，文件无 BOM、无末尾换行。计算整个 JSON 的 SHA-256，输出 64 位小写十六进制。YAML、镜像摘要和请求外层都不能代替应用清单。磁盘大小、节点、OS 镜像和 guest agent 访问范围需要另外核对。
3. [两阶段创建 API](https://docs.phala.com/api-reference/cvms/create-cvm-two-phase-on-one-path)会解析并重新序列化输入，即使使用 `compose_file_raw` 也一样。以 prepare 响应的 `compose_file` 字符串为最终原文。解析外层 JSON 一次，直接以 UTF-8 保存这个字符串，保留所有字节。严禁对回执做排序、格式化、删换行或再次 stringify。只保存清单，不保存或发布含令牌的整份响应。
4. `verifyCompose` 核对平台三项后，用独立渲染的我方字段及已核查的三项重建期望原文，逐字节核对。额外字段、重名键、键顺序变化、格式化或换行变化均拒绝。摘要从返回的原文直接计算，须匹配 `prepare.compose_hash` 和本地预审值。每次准备创建可能返回不同 App ID，必须核对此次准备、提交回执和实机，不能凭相同清单推断同一应用。
5. 部署后读[完整原文](https://docs.phala.com/api-reference/cvms/get-raw-compose-file) `GET /cvms/{cvm_id}/compose_file?raw=true` 的响应体字节。核对预审文件、部署原文、控制台该实例的完整 Compose Hash 和新挑战的 `compose-hash` 事件一致。显示值可去掉前缀 `0x`、转小写，保留全部 64 位。使用 [dstack 的文件哈希](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/vmm/src/app/workdir.rs#L126-L131)和[启动事件](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-util/src/system_setup.rs#L3462-L3521)作交叉检查。事件需经 [client/verify.js](client/verify.js) 验证 Intel 签名和 RTMR3 重放，再按[证明说明](attestation.md)核对 app ID、启动测量值和机器公钥。

创建暂停时，可在另一终端用实际仓库、名称、规格、`--out` 文件和已核准的 64 位摘要执行下列第一行。另有下载的原始响应体时执行第二行。任一比较失败均返回非零退出码。

```powershell
node tools/compose-hash.mjs hash $Repo $Name 16 $PreparedFile $ApprovedHash
node tools/compose-hash.mjs hash $Repo $Name 16 $PreparedFile $ApprovedHash $DeployedFile
```

## 平台字段及首台实测原文

- `tproxy_enabled` 必须是布尔值 `true`。`key_provider_id` 必须是首台使用的 91 字节 DER SPKI 公钥的小写十六进制，其二进制 SHA-256 为 `7186b320bbe72c97f78b70d64767adc08e0b8bd27bfb047203eda8e140501f4b`。这是首台记录的固定值。另按独立的 KMS 参考值复核身份，其他根、区域或轮换需重新审批。
- `pre_launch_script` 按解出的 UTF-8 脚本文本直接计算 SHA-256。v1.0.0 为 `d104dcf547ee3829d7132af363b7f7599063d5af8ed7c4b35abfeb71030512ad`。新版本先离线审查原文、外部下载和启动权限，再在 [compose-hash.mjs](tools/compose-hash.mjs) 的 `scripts` 登记摘要和版本，加入相应回包及篡改测试。`predict` 和 `example` 默认取已审核的 v2 夹具中的公钥与脚本，换默认版本时一起调整来源。更新保留原机的脚本版本，不能自动跟随云端变动。
- [准备原文](tools/fixtures/prepare-returned-compose.json)和[首版原文](tools/fixtures/app-compose-selora-cpu-1.json)相同，SHA-256 为 `bf63a290cc403db6b98182371e66db66c9681d4def3a1cf0a4968b5ed8212a81`。首版容器设 16 GiB，旧自检要求整机至少 15 GiB，导致反复退出。仅作历史迁移输入，不能用于新建或回滚。
- [原地更新后的 v2](tools/fixtures/app-compose-selora-cpu-1.v2.json)给容器 13 GiB。以下两条应同为 `b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973`，仅适用于首台已部署的旧镜像。更换模板镜像摘要后，保留历史夹具和旧摘要，另做新版本的对照测试和审批。

```powershell
node tools/compose-hash.mjs predict seloradark.com/selora-machine selora-cpu-1 16
node tools/compose-hash.mjs hash seloradark.com/selora-machine selora-cpu-1 16 tools/fixtures/app-compose-selora-cpu-1.v2.json
```
