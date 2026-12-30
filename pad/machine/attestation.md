# 机器身份与浏览器验证

平台由可信名单的 `policy.platform` 决定。缺省和 `dstack` 走原流程，`tdx-vm` 见[普通 TDX 虚拟机](#普通-tdx-虚拟机)。拒绝未知平台。机器返回的数据不能选择验证策略。

首台 CPU 机器的原文复算与核对步骤见 [phala-compose.md](phala-compose.md)。[预演](预演.md)使用 `tools/boot-hash.mjs` 处理独立核准的启动值，`tools/phala.mjs attest` 复核两轮新挑战，`tools/browser-cpu.mjs` 供登记前浏览器独立验签。下文通用 YAML 与 H100 命令不能生成首台 CPU 专用清单。

## 演练

在 `pad/machine` 目录的 Linux x86-64 或 WSL Ubuntu 24.04 中执行。需要 Python 3.11+、OpenSSL、curl、tar、gcc、Git 和 Node 24。WSL 的 Windows 挂载盘不支持 Unix socket，需要有权建立私有挂载命名空间。构建和测试只在本机进行。

```sh
bash tools/simulator-build.sh
SELORA_INTEL_FIXTURE=1 node --test test/attest.test.mjs
```

本机 WSL 用 `.cache/linux/node` 代替 `node`。整站演练入口是 `bash tools/check.sh`。初次构建下载固定版本与摘要的 Rust 1.101.0、protoc 30.2 和 [dstack v0.6.9](https://github.com/Dstack-TEE/dstack/tree/v0.6.9/sdk/simulator)，按 Cargo.lock 编译官方 `dstack-guest-agent-simulator`，限制两个并行任务，缓存位于 `.cache/dstack`。已缓存时直接复用。WSL 采用独立的临时挂载，构建上限 4 GiB，运行时 socket 上限 1 MiB，不开放服务端口。

`tools/simulator.mjs` 的 `await simulator()` 返回 `{env,policy,close}`。把 `env` 合进机器进程的环境，把 `policy` 单独交给本机测试页面，结束后 `await close()`。同一个模拟器进程下重启机器会取得相同的三把钥匙。每次新开模拟器都随机生成独立应用根、测试 CA 和 mock 签名种子，用匿名内存文件交给官方二进制，上一轮的封存文件无法跨模拟器启动复用。官方样本的 compose 测量值属于样本里的旧部署，无法用于 Selora 发布。

官方默认模式会修改 `report_data` 并保留旧签名。这里启用[官方签名模拟模式](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/guest-agent-simulator/src/simulator.rs)，重新签发样本，保留 MRTD、RTMR0–3。演练单独固定本次模拟根 SPKI 的 SHA-256，核对证书链、PCK/QE/AK 和报告签名、调试位、RTMR3 与挑战。模拟根没有 Intel 吊销或 TCB 结论。客户端只接受显式的 `simulator: true` 加 `simulatorRoot`，页面和请求地址都限于本机回环。生产服务拒绝 `SELORA_SIM_SOCKET`，生产验证始终固定 Intel 根。

`SELORA_INTEL_FIXTURE=1` 额外验证未修改的官方历史样本和实时公开证书材料。样本有 5,010 字节 TDX quote，其中有效长度 4,940 字节，结尾补零 70 字节。它只能验证 Intel 证书及报告签名路径，不能证明 Selora 的镜像、机器或本次随机挑战。后续厂商吊销、TCB 更新或公开资料过期均可能导致历史样本校验失败。默认离线测试不会联网。

## 身份和报告

生产使用 [Guest API v1](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/docs/guest-api-v1.md) 的 Unix socket `/var/run/dstack.sock`，要求支持 `/v1/GetKey`、`/v1/Attest`、两项 epoch 和 MessagePack 的 dstack 版本。v0 派生结果不同，禁止回退。GetKey 的 `algorithm` 全部为 `ed25519`，每次调用使用独立用途域。只有签名种子用于 Ed25519。另两项使用各自独立的 32 字节输出。

| 用途域 | 机器用途 |
| --- | --- |
| `selora/machine/v1/sign` | Ed25519，签传入的字节，公钥以 base58 发布 |
| `selora/machine/v1/upload` | X25519 私钥，公钥以 64 位小写十六进制发布 |
| `selora/machine/v1/seal` | 模型封存材料，仅在机器内使用 |

`DSTACK_ROOT_EPOCH` 和 `DSTACK_APP_EPOCH` 均默认为十进制 0。机器显式传入并核对返回值。首次部署必须确认这两个 epoch 属于获授权且可恢复的版本。派生依赖 KMS、应用身份、两项 epoch、API 版本、算法和用途域。更新 compose 会改变测量值，KMS 能否继续发放旧应用钥匙取决于升级授权及旧 epoch 的可用性。先在隔离环境用旧机封存的无敏感测试模型核对公钥和解封结果，再决定切换。更换应用或 KMS、轮换 epoch 时需保留旧机恢复能力，走经批准的重封流程。当前版本没有自动迁移。只有机器进程应能访问 socket，挂载为只读仍允许调用 GetKey。

`GET /attestation?nonce=<32 字节小写 hex>` 返回 `{machine,box,request_nonce,report_data,simulator,intel_quote,event_log}`。以下字节串的 SHA-512 记为 B。CPU 路径把这 64 字节直接传给 Attest。GPU 路径见下节。

```text
UTF8("selora/machine/attest/v1") || 00 || Ed25519_public[32] || X25519_public[32] || nonce[32]
```

服务只接受 MessagePack v1 的裸 TDX 与 dstack 栈，导出原始 quote 和重放 RTMR3 所需的完整运行时事件。浏览器独立计算绑定，检查 Intel TDX quote v4、PCK 链、QE 签名、AK 绑定、quote 签名、两处非调试位、Intel root 与 PCK CRL、QE 身份、TCB 签名和有效期，要求状态为 UpToDate。生产浏览器需能读取 `https://pccs.phala.network/` 的响应和证书头，缺失时拒绝。事件按 dstack V1 二进制或 V2 规范 JSON 重算 SHA-384，依次扩展 RTMR3。只接受启动完成前唯一的应用、实例与 compose 事件，并核对发布策略。客户端信任基础是 Intel 证明与已审核的启动测量值，不单独使用 GetKey 的应用签名链作背书。

## H100 双重证明

生产使用 `INFERENCE_DEVICE=cuda` 和 `SELORA_GPU_ATTEST=1`，配一张启用机密计算的 H100、Intel TDX、经审核的 dstack OS v0.6.9 和 [Phala 默认 GPU 策略](https://docs.phala.com/phala-cloud/attestation/get-gpu-attestation)。`requirements.gpu_policy` 只接受缺省、`{}` 或 `{"attest_gpu":true}`。CPU 部署使用 `cpu` 和 `0`。GPU 服务侦听前先用随机挑战检查 guest 返回的启动和现场记录。缺少证据、开启模拟器、501、超时、模式或设备不符均中止。每次证明重新采集，机器同时最多处理两次采集请求，guest 内部串行。AttestGpu 上限 300 秒，客户端生产请求上限 330 秒。网关也须实际测通长请求，启动健康检查需允许首次采集耗时。

签收前从可信版本清单取得三项固定值，再调 `await attest(httpsBase, {composeHash,appId,bootHash,gpu:'nvidia'})`。只有返回 `{machine,box,gpu:'nvidia'}` 且公钥与已审核记录一致时才能把该机列为 GPU 机器。旧版登记服务可能过滤额外字段，须由调用端明确传入 `gpu`。即使策略未传该字段，出现受测量的 GPU 事件或 GPU 证明时也会触发强制核验。CPU 机器仍返回 `{machine,box}`。机器声明的 GPU 名称或显存不充当信任依据。

### 证据与字节

1. 机器先调 [Guest API v1 AttestGpu](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/guest-agent/rpc/proto/agent_rpc_v1.proto)，请求的十六进制 nonce 是 `SHA256(UTF8("selora/gpu/nonce/v1") || 00 || B)`。取 `bundles` 原数组作为响应的 `gpu.fresh`。要求一个 NVIDIA `nvidia-nvattest-collect-evidence-json-v1` 包，evidence 解码为原始字节 F。[guest 的采集器](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/nvattest/src/lib.rs) 将 nvattest 的 evidences 数组单独编码，F 是这一数组的原字节。
2. 对 GPU，传给 `/v1/Attest` 的 report_data 是 `SHA512(UTF8("selora/machine/attest/gpu/v1") || 00 || B || SHA256(F))`，摘要均按原字节拼接。同步请求 `include_boottime_gpu_evidence:true`，把 `boottime_gpu_evidence` 原数组作为 `gpu.boot` 返回。GPU 专用域把现场证据、签名和加密公钥、浏览器的挑战一同绑定到 TDX，剥离 GPU 包无法通过 CPU 验证。
3. 浏览器先重算 report_data，验 TDX 及 RTMR3。只接受 `system-ready` 前按顺序各一次的 `gpu-policy-hash` 和 `gpu-attestation`。核对默认策略的规范 JSON 摘要，检查[启动事件 v3](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-util/src/system_setup.rs) 的单卡、NVIDIA、CC on、禁用 DevTools 和调试、安全启动。将事件中的 `evidence_sha256` 与唯一 `nvidia-nvattest-boottime-json-v1` 包中 evidence 十六进制解码后的 SHA-256 对比。重排 JSON 或修改换行会失败。检查启动记录的 GH100、测量结果、nonce 匹配、设备签名、固件标识、驱动和 VBIOS 参考清单及证书状态。
4. 浏览器从 F 解出 Hopper SPDM 1.1 和 PEM 链。固定 NVIDIA [Device Identity CA](https://github.com/NVIDIA/attestation-sdk/blob/a67d0552f640d286d458bd30e56bff29bd96ecf1/nv-attestation-sdk-cpp/src/internal/certs.h) 公钥，验五级证书、期限、用途、P-384/SHA-384 设备签名、签名覆盖的挑战、64 个 48 字节测量记录的格式和 FWID 扩展。按 [NVIDIA SDK](https://github.com/NVIDIA/attestation-sdk/blob/a67d0552f640d286d458bd30e56bff29bd96ecf1/nv-attestation-sdk-cpp/src/gpu/evidence.cpp) 解读驱动和 VBIOS，匹配启动记录的版本、设备叶证书十进制序列号 UEID。仅支持单卡 Hopper，拒绝 PPCIe、NVSwitch 和未知新模式。旧固件缺模式标志时依赖启动 CC 策略。GH100 身份不单独证明租约型号、显存容量或某次推理确实使用了 GPU。

### 信任范围及复验

- 浏览器只需能访问机器 HTTPS 域名与 `https://pccs.phala.network`，在 CSP 的 connect-src 和服务端 CORS 同时放行。GPU 现场验签使用 Web Crypto，不向 NVIDIA 发送数据。dstack 启动时运行 nvattest 本地验证，经平台代理或直连 [RIM](https://docs.nvidia.com/attestation/quick-start-guide/latest/rim_guide.html) 的 `rim.attestation.nvidia.com` 和 [OCSP](https://docs.nvidia.com/attestation/cloud-services/latest/ocsp/ocsp_api.html) 的 `ocsp.ndis.nvidia.com`。真实代理、鉴权、可用性和资料更新时间需要上机确认。
- 启动记录是受测量系统运行本地验证器的结果，示例 detached EAT 的 alg 为 none，没有可独立验签的厂商 JWT。浏览器信任经过审核的启动程序和当时的 RIM、OCSP 结论，包括平台可能缓存的 OCSP 响应。它没有按现场报告重新获取签名清单、逐项比对参考值或实时查询撤销状态。若需独立复验，将 F 原样写入受控目录的 `fresh.json`，在独立受信环境用 [NVIDIA CLI](https://docs.nvidia.com/attestation/nv-attestation-sdk-cpp/latest/sdk-cli/command-reference.html) 执行 `nvattest attest --device gpu --verifier local --gpu-evidence-source file --gpu-evidence-file fresh.json --nonce "$GPU_NONCE" --format json`。GPU_NONCE 必须从本次 B 算出。核验退出状态、result_code、设备数、nonce、CC 模式、证书状态、全部测量及 UEID。若服务需要凭据，另行授权并由部署方安全配置。
- 另一选择是授权的 [NRAS](https://docs.nvidia.com/attestation/quick-start-guide/latest/attestation-examples/hopper_single_gpu.html) 服务端验证。它会接收设备证书和标识。使用 `https://nras.attestation.nvidia.com/v4/attest/gpu`，按[厂商 SDK](https://docs.nvidia.com/attestation/nv-attestation-sdk-cpp/latest/api/group__attestation__result__verification.html) 从固定域名取 JWKS，复核总令牌、子令牌、签名、签发者、有效期、摘要、nonce、UEID 和测量结果。该分支未接入、未调用。不要将服务密钥交给浏览器。
- 两种证据的组合可复核启动与当前响应的身份一致性。NVIDIA 报告不直接签署 TD 身份，仍无法排除远端转发或独立证明 PCIe 物理归属。更强的设备绑定需要平台提供 TDISP/TEE-IO 等证明。首台机器应在放入任何私密权重之前，先用不同 nonce 取两次证明，确认现场报告不同且 UEID 一致，独立复核当前测量和吊销，重启后再验公钥与磁盘恢复。

### 官方样本

在 `pad/machine` 运行以下命令。默认离线读 .cache，缺样本会跳过对应项。设置第一个变量后缺项会从固定的官方版本取回并在内存中核对 SHA-256。Windows 安装有约定 Playwright Core 及 Chrome 时可运行后两行，不开监听端口。

```powershell
$env:SELORA_GPU_FIXTURE='1'
node --test --test-isolation=none test/gpu-attest.test.mjs
$env:SELORA_GPU_BROWSER='1'
node --test --test-isolation=none test/gpu-attest.test.mjs
```

[dstack H100 启动样本](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-util/tests/fixtures/gpu_attestation_h100.json) 的原件摘要为 `b969d546cc3781816167264cccaeff4b720d08012546a7fbd8f00f29e49fd4d7`。用模拟事件检查摘要、顺序和策略。[NVIDIA 签名报告](https://github.com/NVIDIA/attestation-sdk/blob/a67d0552f640d286d458bd30e56bff29bd96ecf1/nv-attestation-sdk-cpp/unit-tests/testdata/hopperAttestationReport.txt) 与[证书链](https://github.com/NVIDIA/attestation-sdk/blob/a67d0552f640d286d458bd30e56bff29bd96ecf1/nv-attestation-sdk-cpp/unit-tests/testdata/hopperCertChain.txt) 按接口封装后通过独立验签，驱动 580.159.03，VBIOS 96.00.74.00.20，模式 MPT。[另一份官方报告](https://github.com/NVIDIA/attestation-sdk/blob/a67d0552f640d286d458bd30e56bff29bd96ecf1/common-test-data/serialized_test_evidence/hopper_evidence.json) 为 PPCIe，单卡策略拒绝。启动样本和签名报告的 UEID 不同，原件组合遭拒。测试只在模拟配对分支修改启动声明验证比较逻辑。缺少同一 H100 的完整 TDX、启动记录、当前证据和新挑战，尚未完成真机端到端验收。

## 普通 TDX 虚拟机

[上机单](vm-deploy.md)对应 VoltageGPU、Ubuntu 24.04 和一张 H100。此类主机没有 dstack 事件日志、KMS、应用层度量或启动期 NVIDIA RIM、OCSP 核验。运营方有 root，可更换进程、取得密钥、读出模型或对话。不能向创作者承诺运营方不可见。启用该平台须单独披露这一点。

### 密钥与启动

- `MACHINE_PLATFORM=tdx-vm` 的生产服务要求 CUDA 和 GPU 证明同时开启，禁止模拟器。只有空数据目录会初始化。用系统随机源独立生成 32 字节 Ed25519、X25519 种子和 32 字节封存材料。写入 `DATA_DIR/.vm-keys/`（0700）下的 `sign`、`upload`、`seal`（各 0600），外部 `.vm-identity`（0600）固定三项有序摘要。启动核对属主、权限、类型、长度、链接数、摘要和相互独立性。缺项、半写入、校验失败或原有数据缺身份均停止，禁止删掉重建。摘要只能发现意外损坏，不能防止有权限的人替换整组文件。整卷丢失和全新空卷无法区分，公钥改变必须拒绝旧登记。无 KMS，密钥和模型密文同盘，释放会销毁该身份和数据。
- 继续执行 swap 为零、core 软硬上限为零、tmpfs、宿主 RAM、cgroup v2 与原显存预算检查。另做真实 TSM 随机挑战、单张 H100 型号查询及 [NVIDIA CC 两项查询](https://docs.nvidia.com/confidential-computing/virtual-machines/deployment-guide/guest)。`nvidia-smi conf-compute -f` 必须明确 ON，`-d` 必须明确 OFF。查询失败、未知文本、DevTools 或非机密模式均拒绝。身份初始化时再用随机挑战实际采集签名证据，缺 CLI、签名无效或无法出 quote 均不提供业务服务。自检失败时仅公开受控的诊断项，晚于自检的启动失败请按操作单在容器内复核。
- [TSM 读取器](vm-tsm.mjs) 可直接读系统 configfs。Compose 下由无网络的独立进程读唯一可写的 report 挂载，经专用 Unix socket 传 64 字节请求和原始 quote。生产拒绝测试变量 `SELORA_TSM_DIR`。每次用新子目录，检查 generation 从 0 到 1，写入和关闭 inblob 后读 outblob，在 finally 移除目录。最多两个请求在途，串行读，单次 30 秒超时。若内核读取仍未退出，后续请求不能越过清理步骤。按[平台说明](https://docs.voltagegpu.com/pods/confidential-vm/verify)以 v4 的 `636 + uint32le(q[632:636])` 取有效长度，只裁掉全零尾部，拒绝非零填充和截断。本地核对 TDX v4 头及 `[568,632)` 原字节，浏览器独立验证整个签名链。

### 证明和信任范围

1. 接口、挑战和 B 同上。VM 回包在原字段上加 `platform:'tdx-vm'`，固定 `simulator:false` 和 `event_log:[]`。仅提供 `gpu:{fresh}`。参照 [guest-agent v0.6.9](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/guest-agent/src/gpu_attest.rs)、[collect_evidence](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/nvattest/src/lib.rs) 和 [NVIDIA CLI](https://docs.nvidia.com/attestation/nv-attestation-sdk-cpp/1.2.2/sdk-cli/command-reference.html)，调用 `nvattest collect-evidence --device gpu --nonce "$GPU_NONCE" --format json`，其中 GPU_NONCE 为 `gpuChallenge(B)`。需退出码、result_code 同为零。只编码单元素 evidences 数组，UTF-8 紧凑 JSON 取 hex，包为 `[{vendor:'nvidia',format:'nvidia-nvattest-collect-evidence-json-v1',evidence}]`。将 `gpuReport(B,fresh)` 写入 TDX。传回的正是参与摘要的那些字节。
2. 浏览器用独立审核的完整名单项调用 `attest(row.address,row)`。地址为独立 HTTPS 域名的 origin。VM 分支拒绝模拟根、非空或缺失的事件日志、异平台或额外 boot。先核对请求 nonce、两把公钥与现场证据绑定的 report_data，调用无模拟根的 `tdx(q)`，全量验证 Intel PCK 链、QE 身份与签名、AK 绑定、quote、两处非调试位、签发材料有效期、吊销和 UpToDate。获取公开材料需要访问 PCCS。无法验证时停止。
3. `vmHash` 为 `SHA256(q[184:568])` 小写 hex。连续八个 48 字节寄存器为 MRTD、MRCONFIGID、MROWNER、MROWNERCONFIG、RTMR0–3。RTMR3 也须匹配，无日志可重放。没有 appId、composeHash 或受证明的容器版本。变更启动环境后须独立重新核准，不能把目标自报值自动写入名单。
4. H100 名单必须带 `gpu:'nvidia'` 和十进制字符串 `gpuUeid`。调用原 `gpuDevice(fresh,gpuChallenge(B))` 核对 NVIDIA 根、五级证书、GH100 身份、P-384 SPDM 签名、挑战、测量结构、FWID 与支持的模式，设备叶证书序列号须等于登记 UEID。返回 `{machine,box,platform:'tdx-vm',gpu:'nvidia'}`。无 GPU 策略只接受无 GPU 证据且直接绑定 B 的 VM 证明，部署模板与登记工具始终要求单卡。两路策略不互相回退。
5. 浏览器可以复查 GH100 对本次挑战的签名及登记 UEID。CC ON、DevTools OFF 是本机自检，未受度量的软件可以伪造状态输出。特别是缺少 FEATURE_FLAG 的旧固件，不能把签名成功解读为浏览器独立验证了机密模式。这里没有按 RIM 匹配全部 GPU 参考值、复核 GPU OCSP、验证 NVIDIA 签发的鉴定结论、排除远端转发或证明某次推理确实由该卡执行。GH100 身份也无法单独证明销售型号与 80 GB 容量。

### 本机复验

在 Ubuntu 24.04 的 `pad/machine` 用既有官方样本和模拟器运行 `.cache/linux/node --test --test-concurrency=1 test/*.test.mjs tools/test-*.mjs`。Windows PowerShell 用 `$env:SELORA_GPU_BROWSER='1'` 后执行 `node --test --test-isolation=none test/gpu-attest.test.mjs test/vm-verify.test.mjs`。样本的挑战不同，测试模块用临时公钥和签名模拟配对，拦截 PCCS。另用生产代码验原始签名、拒绝临时重签。生产模块没有选择测试公钥的接口。固定探测挑战只检查能力。登记前从可信渠道取得预期启动值、UEID 和签名公钥，使用 [vm-policy.mjs](tools/vm-policy.mjs) 完整验证两个独立随机挑战。

另外用 dstack v0.6.9 的 [tdx_quote.bin](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-attest/tests/tdx_quote.bin) 与[同期签名材料](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-attest/tests/tdx_quote_collateral.json) 复跑未改动的生产 Intel 验证链。Node 和 Chrome 测试在本进程内把时间固定到 2025-06-20 04:00 UTC，四个 PCCS 响应只从归档生成，再将时间推进到 2026-12-01 要求拒绝过期材料。此项证明历史签名与时效检查有效，不能用于判断当前主机的 TCB。

## 发布前复现

CPU 生产客户端调用 `await attest(httpsBase, {composeHash, appId, bootHash})`，GPU 增加上述 `gpu:'nvidia'`。返回的 `machine` 与 `box` 只能在当前验证通过后使用。策略必须来自独立审核的发布材料，不能从被核验端点自动填充。三项均为小写十六进制。

1. 固定本次源码版本、构建结果、镜像的不可变 digest、内存档位，以及两个 epoch。保留最终交给 dstack 的原始 `app-compose.json`，将镜像构建记录与这份清单随发布材料一起存档。清单中所有字段都需要审阅，尤其关注可替换镜像、额外服务、环境变量、脚本、调试和日志开关。
2. 下列命令展示 CPU 8 GiB 的哈希复核。H100 使用[上真机操作单](上真机.md)中的 GPU 渲染参数。第一条输出部署用 YAML，第二条验证清单内嵌 YAML 与关键策略，再对文件原字节计算 SHA-256。第三条的结果应与第二条和报告里的 `compose-hash` 相同。换行、缩进、字段顺序都会影响摘要。单独的 YAML 或尚未生成的镜像无法确定最终值，详见[官方哈希实现](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/vmm/src/app/workdir.rs#L126-L131)。

   ```sh
   node tools/compose.mjs "$SELORA_IMAGE" 8
   node tools/compose.mjs "$SELORA_IMAGE" 8 app-compose.json
   sha256sum app-compose.json
   ```

3. 独立核对 KMS 授权的 20 字节 `appId`，用可信 dstack OS 构建、版本和机器配置取得预期 MRTD、MRCONFIGID、MROWNER、MROWNERCONFIG、RTMR0、RTMR1、RTMR2。将这七个 48 字节寄存器按报告字节序依次拼接取 SHA-256，即 `bootHash`，对应 quote v4 的 `[184,520)`。这固定了启动结果，客户端只重放运行时 RTMR3。新硬件规格、启动配置、OS 或 compose 更新可能需要独立再审核。
4. 真机上核对非 root 容器读取 socket 的权限、KMS 和磁盘策略、浏览器 CORS、证书资料、随机挑战、原始清单、升级恢复及镜像对应关系。目前有模拟器、历史 Intel 报告及分开的 GPU 官方样本验证。尚无正式镜像、部署清单、启动基线或线上策略。
