# 镜像复建与 Phala Cloud 放行检查

首台无显卡 TDX 已用 `seloradark.com/selora-machine@sha256:38214da0b85a309abaa1ddae7dde77b51245baebf791940d625fd0e6ebdf80f1` 和 [v2 清单](tools/fixtures/app-compose-selora-cpu-1.v2.json)预演。见[预演操作单](预演.md)与[专用 CPU 部署件](phala-compose.md)。下方双路径脚本、通用模板及[上真机操作单](上真机.md)留给以后的 H100。创建、发布、更新、付费步骤只供获批后执行。

`tools/phala.mjs` 和清单校验均在运维端使用。创建不传 `tproxy_enabled`，校验平台补入的三项，凭据支持 `PHALA_CLOUD_API_KEY` 和 `PHALA_API_KEY`。原机升级用 [update 子命令](phala-api.md#原机更新)，保留旧清单和原 App ID，提交完整清单预审后再按哈希确认。使用旧镜像调整内存即可复现首台 v2。要启用新的自检诊断等服务端改动，必须重新构建镜像。

## CPU 镜像复建

在 Ubuntu-24.04 的 `pad/machine` 运行，每轮换新输出目录，避免覆盖旧包。输入是固定的 Linux amd64 Node 24.24.0 trixie 和 llama.cpp b13805 CPU 包。构建阶段运行 GGUF 与封存测试。最终从 scratch 仅复制运行库、Node、prlimit、CPU 推理文件和服务所需源码，UID/GID 1000。BuildKit 独立实例的 CPU 配额为双核。产物对比和容器实测见[任务回执](../../设计/任务书/31-回执.md)。

```bash
mkdir -p .cache/cpu31
MACHINE_PROFILE=cpu RELEASE_DIR=.cache/cpu31/rebuild-a bash tools/build.sh ghcr.io/owner/selora-machine:cpu31
MACHINE_PROFILE=cpu RELEASE_DIR=.cache/cpu31/rebuild-b bash tools/build.sh ghcr.io/owner/selora-machine:cpu31
cmp .cache/cpu31/rebuild-a/inputs.sha256 .cache/cpu31/rebuild-b/inputs.sha256
python3 tools/audit-oci.py .cache/cpu31/rebuild-a .cache/cpu31/rebuild-b
```

本地标签只用于导出及导入。禁止用上述占位命名空间发布。任务 31 的旧版 CPU 镜像曾两次复建一致，这项结论只对当时输入有效。对新构建核对两份 manifest、审核镜像内容，将新摘要固定到 [docker-compose.phala.yml](docker-compose.phala.yml)。保留历史夹具，更新新发布的预测值和对照测试，重新运行 `tools/container-check.mjs`。获准发布后按自有仓库流程推送，核实远端摘要及匿名拉取。按新清单复核 [启动基线](boot-reference.md)和机器策略，升级后重新验证应用身份、原公钥、旧卡与推理。下方未实测的构建说明针对历史双路径制品。

## 规格与预算

[Phala 官方报价](https://phala.com/pricing) 与 pad/config.json 中 CPU 两档相符。按每月 730 小时恒定运行，未含额外存储、流量、税费和升级重叠时段。

| 规格 | vCPU / 标称内存 | 美元每小时 | 美元每月 | CPU 单文件理论上限 | 容器 / 推理预算 |
|---|---|---:|---:|---:|---:|
| tdx.large | 4 / 8 GB | 0.232 | 169.36 | 2,908,050,773 字节 | 6 / 4 GiB，估算 |
| tdx.xlarge | 8 / 16 GB | 0.464 | 338.72 | 9,171,544,746 字节 | 13 / 11 GiB |

按 [maxModelBytes](inference.mjs) 的 CPU 路径计算，实际容量还受磁盘余量、试载和并发影响。8 GB 档的推算及真机验收要求见[内存预算](phala-compose.md#部署输入)。

上表供保留 CPU 路径时参考。H100 方案假设容器可分配 96 GiB 主存、72 GiB 显存预算和 100 GiB 模型目录配额，宿主系统另需内存和磁盘。默认单文件最多 32 GiB，最多 8 个常驻模型，串行生成，估计见[推理](inference.md)。开机前核对合同和实际容量。

## 两条构建路径

1. 在 Linux x86_64 安装 Docker Engine、Bash、GNU tar/coreutils、curl、Python 3.8+，使用受信任的本地 Docker socket。预留足够的磁盘供构建层、临时解压和导出。没有 GPU 也能构建。用干净的同提交 LF 源码进入 `pad/machine`。执行 `bash tools/build.sh ghcr.io/owner/selora-machine:release-001`，换成自己的命名空间与唯一标签。命令会下载并校验 Buildx，启动临时 BuildKit builder，最后只移除本次 builder。构建失败保留现场，下一次换干净工作目录。
2. [工作流](.github/workflows/machine.yml) 只支持手工触发，仅读源码，调用同一脚本，保留 OCI 和记录三天，不登录、不推送。授权后若只把 machine 目录作为私有仓库，工作流已位于仓库根下 `.github/workflows/`。若采用完整项目仓库，要在授权后把该文件放到仓库根的同一路径，GitHub 不扫描嵌套工作流。不要把本机项目、模型或缓存整包传入。CI 运行与产物存储可能产生费用。本次没有创建仓库或运行工作流。
3. 比较两份 `.cache/release/inputs.sha256` 和 `digest.txt`，并审查 `build.json`、构建日志、许可、漏洞和最终层。摘要对应单一 linux/amd64 OCI image manifest。脚本复核该 manifest、config 和每层 blob。外层 tar、GitHub 下载包、构建记录或顶层 index 的文件摘要可能不同。发布使用 Skopeo，`bash tools/build.sh 同一完整标签 --push` 会重查已审 OCI、保留摘要、推送一次并回读远端 manifest。推送若中断先查目标 digest，不能盲目重发。

复现条件包括相同源码、文件列表、换行、构建目标和标签，固定 Dockerfile 内全部来自官方的基础镜像和预编译包摘要、[Buildx 0.39.1](https://github.com/docker/buildx/releases/tag/v0.39.1) 二进制校验值与 [BuildKit 0.35.2](https://github.com/moby/buildkit/releases/tag/v0.35.2) amd64 镜像摘要。脚本以同一 tar 顺序、UID/GID、权限、时间戳输入，使用内置 Dockerfile frontend、`SOURCE_DATE_EPOCH=1`、[rewrite-timestamp](https://github.com/moby/buildkit/blob/master/docs/build-repro.md)、gzip 6、同一 OCI 媒体类型，禁用内联 provenance/SBOM。签名、来源与扫描报告应另存。避免注入动态参数、日期或标签，不允许仓库改写媒体类型或重新压缩。复建时对照 config/history/diff_ids 和压缩层逐项定位差异，摘要不一致不可发布。此方法复现的是固定二进制的镜像打包，未做 CUDA 工具链源码自举，也未在本机实证两次构建一致。

## 构建和发布物

1. 用 `bash tools/check.sh --all` 验收，再按上方同一脚本复建。Dockerfile 固定两个 Node 24.24.0 trixie amd64 manifest 摘要，校验 [llama.cpp b13805](https://github.com/ggml-org/llama.cpp/releases/tag/b13805) 的 Linux CPU、CUDA 12.8 和 cudart 三包 SHA-256。构建阶段复跑解析和封存测试，最终镜像检查启动依赖。构建上下文白名单排除缓存、模型、运行数据和本地工具。H100 驱动来自宿主 NVIDIA 容器运行时。确认 CUDA 12.8、设备和驱动库可见，非 root 用户能够访问所需设备及 dstack socket。
2. 复核镜像层、架构、漏洞扫描结果、许可、源码提交、构建日志和依赖摘要。发布获批后记录仓库实际返回的不可变引用，如 `registry.example/selora/machine@sha256:<64 lowercase hex>`，保存构建证明。源码与镜像的对应关系需要独立构建核查。硬件报告本身无法证明某段源码被正确编译。
3. 将不可变引用放到 shell 变量 IMAGE。用 `node tools/compose.mjs "$IMAGE" h100 > machine.release.yml` 渲染固定版本，`docker compose -f machine.release.yml config --quiet` 检查。H100 必须为一个 NVIDIA 设备、CUDA、GPU 证明、cgroup v2 的 96 GiB memory.max 和 94 GiB 共享内存。Phala CPU 使用 `tools/compose-hash.mjs`。使用 UTF-8、LF、无 BOM。不要直接提交未渲染模板。
4. 在 Phala Cloud 选择 Intel TDX、支持 dstack v1 GetKey/Attest 的生产 OS（本机模拟器 0.6.9），锁定 OS 镜像和 KMS 策略，使用稳定 app ID 和 root/app epoch。关闭 SSH、dev-box、调试、预启动脚本、自动清盘、临时盘、公开日志与系统信息。仅发布 41240 到受控 HTTPS 网关，禁用代理缓存、请求体和响应体日志，开启 SSE 无缓冲，允许至少 4 MiB + 28 字节的块。网关传来的 X-Forwarded-For 不受信任，机器按 TCP 对端计数，需要单用户限流时另在可信网关做。
5. 通过 [创建 CVM 的两阶段 API](https://docs.phala.com/api-reference/cvms/create-cvm-two-phase-on-one-path) 首先只准备配置。传入实际实例规格、固定 OS、`ssh_key_ids: []`、`prefer_dev: false` 与 `compose_file`，其 runner 为 docker-compose，docker_compose_file 等于上一步 YAML，public_logs、public_sysinfo 为 false，key_provider 为 kms，禁用额外脚本和环境覆盖。核对完整返回和计费后才能 commit。若通过任务 23 适配器提交，也必须检查平台补入的默认字段。上线权限和密钥由运营端管理。不要在容器里放云 API 凭据。
6. 把返回的 **compose_file 字符串解码一次**，将字符串原始 UTF-8 字节另存为 app-compose.json。不要 stringify 该字符串、格式化、重排字段或补换行。用 `node tools/compose.mjs "$IMAGE" h100 app-compose.json` 逐字核对 YAML，再对完整 app-compose.json 取 SHA-256。与 prepare 的 compose_hash、上线后重放的 compose-hash 事件一一比对。工具做常见危险字段检查，其余字段仍须人工审查。发布审定过的无密钥原文件、镜像引用、规格和提交号，第三方即可重算。切勿公布 prepare 返回的令牌或整份回执。
7. 从独立审核的启动基线取得 appId、bootHash，连同 composeHash 分发到站点的可信配置，参见 [证明](attestation.md)。不从待验机器自动学习生产信任。首次验报告后登记 machine 公钥。测试 GET /health、/status、随机 nonce、上传、版本、重启和签名回执，核对真实流量经过网关后仍可读取 X-Selora-Receipt。禁止将演练 policy 带上线。

## 轮换、备份和恢复

[固定版 KMS 的密钥派生](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/kms/src/crypto.rs) 使用 KMS 根、app ID、app epoch。[Guest v1](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/guest-agent/src/rpc_service_v1.rs) 再按指定 root/app epoch、域和算法派生。此实现明确锁定两个 epoch，模板默认均为 0。实际 KMS 应在首发前核对支持值。compose-hash 改变会改变批准条件，同一应用仅更新 compose、同 KMS 根和 epoch、同派生域和算法、授权同时成立时，预期机器公钥和封存钥匙稳定。新的应用、换 KMS、epoch 或派生实现均不能假定可解旧盘。即使同钥，新实例也不会自动得到原来的文件。

- 上线前要求创作者保留原 GGUF。保留旧镜像、旧 policy 和密封卷的可恢复快照。锁定谁有权批准新版本。能给同一 KMS 身份授权任意 compose 的人可能让未来代码读取旧模型。要求独立审查、受控授权和公开变更历史。若运营方可单方面批准任意新代码，不得承诺运营方永远不能接触权重。
- 同身份升级先停新上传并等在途会话完成，保持旧机只读推理。记录全部版本出生证和链上最新根。对静止的 `selora-machine-v1` 做一致副本，包含每个目录的 session.json、weights.sealed、result.json 和已核实的 mints.json。先确认平台真的支持该卷快照恢复，或用获审的机内备份作业只同步密封目录。禁止清空 Docker 存储，禁止两个写进程同时挂同一卷。单机无第二实例时使用维护窗口和原卷更新，不承诺零停机。
- 用 [更新预检](https://docs.phala.com/phala-cloud/phala-cloud-cli/deploy) 和上面的方法生成新发布物。核对并批准两个版本短暂共存。获得额外机时授权后，在同一 app 身份的独立实例恢复密封副本。先核对真实报告和 machine、box，再做全量读回推理，逐一验签。启动先检查旧签名和首块，实际加载会核对每块和最终摘要。成功后更新公开机表和入口，切流后再开放上传。旧实例保留到回滚窗口结束。遇错保持旧服务，恢复旧 policy，禁止覆盖旧卷。切流后的新增版本必须另行同步才可回滚。
- 若密钥变化，保留旧实例与 KMS 授权。新机用独立空卷，创作者核验新报告、用原 owner 重新上传原始文件。逐版核对 params、commitment 与旧卡完全相同，再由后端按授权流程登记新机器和签名，保留旧卡与链上历史。首个迁入版本用空 previous，其余用新机已收录的前一版根。当前没有导出明文或远程换钥接口。丢失原文件且旧密钥已不可用时无法恢复。原文件缺失而旧机仍可读时保持旧机，先另行审核专用可信迁移程序，禁止直接换钥。

## 真机放行检查

- [ ] 核准预算、区域、实际实例和磁盘容量、KMS 权限、回滚方案。确认生产策略不允许任意版本重新取得同一钥匙。
- [ ] 确认镜像摘要、完整 app-compose、OS 启动基线、SGX/TDX 厂商材料、RTMR3 和非调试状态均通过独立验证。实测 PCCS 跨域与证书有效期。确认官方模拟根和错误 nonce 均被拒。
- [ ] 实测非 root 容器用户可访问 dstack.sock 并写入专用加密卷，禁止宿主根挂载和 Docker socket。若需要 socket 专用组，先在模板显式追加已核实的 GID 并重算哈希。检查 /proc/swaps 为空、core 为 0、/dev/shm 有效容量、匿名文件与 /proc 描述符可读。
- [ ] 只开放 41240，外部 API 走 HTTPS。验证 IP 配额、无内容日志、上传中断、存储不足、畸形文件、重放、强杀和恢复、CPU 内存峰值与超限退出。检查子进程无遗留。另做磁盘配额、过期会话清理和拒绝服务压测。
- [ ] mint 映射由已验证链上注册信息生成，以临时文件加原子改名写入卷内 mints.json，格式为 `{"<mint>":"<commitment>"}`。本服务只读，不自行索引链。映射未接入时用 commitment，试用页始终用链上期望根验回执。
- [ ] 测试生产版 Chrome 的 File、Web Crypto、钱包 signMessage 与两种聊天。生产数据不沿用测试 policy、随机测试钱包、模拟器或任何模型样例。
