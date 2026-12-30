# Selora 机器

**VoltageGPU 普通 TDX VM + 单张 H100** 走[VM 操作单](vm-deploy.md)。首次一小时只探测时先用 [vm-probe.sh](tools/vm-probe.sh) 和 [vm-check-evidence.mjs](tools/vm-check-evidence.mjs)。生产必须显式设置 `MACHINE_PLATFORM=tdx-vm`、`INFERENCE_DEVICE=cuda`、`SELORA_GPU_ATTEST=1`。使用 [VM Compose](docker-compose.vm.yml)，镜像按操作单从原 CUDA 构建阶段加 [VM 运行层](Dockerfile.vm) 构建。此类机器允许运营方 root，没有 KMS 或应用度量，详见[证明边界](attestation.md#普通-tdx-虚拟机)。下文 KMS、模拟器、CPU 预演与 Phala 操作适用于缺省或显式 `MACHINE_PLATFORM=dstack`。

首台改为 Phala Cloud 无显卡 Intel TDX，创世模型 SeloraX 1.0。先读[预演操作单](预演.md)、[CPU 清单与哈希](phala-compose.md)和[控制命令](phala-api.md)。单卡 H100 的[原操作单](上真机.md)仅在将来启用显卡时使用。生产环境为 Linux x86_64、Node 24.13 或更高版本、cgroup v2、dstack v1 和 llama.cpp b13805。CPU 和 CUDA 共用上传与回执协议。详见 [attestation.md](attestation.md)、[gguf.md](gguf.md)、[inference.md](inference.md)、[deploy.md](deploy.md)。

首台使用 `MACHINE_PROFILE=cpu`、[Dockerfile.cpu](Dockerfile.cpu) 和 [docker-compose.phala.yml](docker-compose.phala.yml)。构建命令未传 profile 时沿用旧 H100 路径。当前容器实测记录和复跑命令见[任务 31 回执](../../设计/任务书/31-回执.md)。不要用下面的源码模拟或 `--all` 代替该验收，后者还会联网访问 PCCS。

## 本机复跑

从 `G:\Build\Selora\pad\machine` 执行。需要 Ubuntu-24.04 WSL、Python 3.11+、OpenSSL、curl、tar、C 工具链、Git 和网络。WSL 下从 Windows 盘编译用私有 tmpfs，需要该发行版有 unshare 和 mount 权限。默认端口 41240，内部 CPU 工作进程仅用 41241–41248，模拟器走 Unix socket。第一次构建下载 SDK、固定版 Rust 和 CPU 工具，双线程编译。缓存均在 .cache，公共测试输入与机器数据分目录。

```powershell
.\tools\check.ps1
```

- `-Mode all` 追加 Intel 历史报告在线证书校验、NVIDIA 和 dstack 公开样本、8 MiB 合成拒签与 Qwen2.5 1.5B 中文测试。`-Mode bench` 和 `-Mode capacity` 可分别复跑最后两项。旧 2 GiB 单张量仅能数参，运行时必须拒签，现已停用。每次完整测试会在 .cache/run-* 保留约 1.34 GiB 新密封数据。测试下载物见 [tools/assets.mjs](tools/assets.mjs)，使用公开 Apache 2.0 [SmolLM2](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF) 和 [Qwen](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF)，固定 revision 和 SHA-256。
- `-Mode browser` 用本机 Playwright Core 驱动 Chrome。拦截本地测试页，把 File、钱包、校验模块和流式 UI 回调放进浏览器，直接请求机器。浏览器脚本独立于 Node 验收。
- `-Mode local` 仅供本机联调，打印一次本轮公开 policy，并存入测试目录的 policy.json。后端用 `MACHINE_PROVIDER=local`、`LOCAL_MACHINE_URL=http://127.0.0.1:41240` 附接。模拟器每次新开都产生随机测试根，停止后不要把该轮数据当作持久存储。重启测试保留同一模拟器，只杀机器进程。
- Linux 用 `bash tools/check.sh`，可传 `--all`、`--bench`、`--capacity` 或 `--local`。Windows 脚本另外调用 `node tools/cross.mjs` 用相邻项目的发币库和后端验签。只有存在对应文件才运行该项。服务入口是 `node server.mjs`，缺少 dstack 时启动失败。
- 纯计数直接执行 `node tools/count.mjs path/to/model.gguf`，不需要模拟器或联网。
- 单卡 WSL 实测另见 [inference.md](inference.md)。显卡证明样本的 Chrome 入口见 [attestation.md](attestation.md)。约定端口为外层 41240、工作进程 41241–41248、本机速度测试 41249。只有 41240 可经 HTTPS 网关访问。

## 上传页和试用页

从可信站点加载整个 client 目录。policy 由独立审核的版本清单给出。不能把目标返回的公钥、composeHash 或模拟器标志直接当作信任配置。

```js
import { preflight, upload } from './client/upload.js'
import { attest } from './client/verify.js'
import { chat } from './client/chat.js'

const meta = await preflight(base, file)
showSupply(meta.params, meta.coins)
if (!meta.fits) throw Error(meta.reason)

const signed = await upload(base, file, {
  policy, owner, signMessage, previous: '', signal,
  onSession: state => storeLocally(state),
  onProgress: (received, total) => updateProgress(received, total)
})
const {machine} = await attest(base, policy)
const {commitment} = signed.card
const response = await chat(base, {
  model: commitment, messages, stream: true, max_tokens: 128
}, {machine, commitment, signal, onDelta: renderProvisionalText})
renderVerifiedText(response.text)
```

owner 是 Solana base58 公钥。signMessage 接收 Uint8Array，返回 64 字节签名或带 signature 的钱包结果。previous 是旧版 commitment，新模型传空字符串。续传传相同的 owner、previous、file、policy 和额外的 session，原样取回 onSession 保存的对象，含不可导出的 CryptoKey。使用内存或受信任同源 IndexedDB 结构化克隆，不可 JSON 序列化、上报或分享。上传成功后清除该会话。使用方自行将 {card,signature} 交给发币库。已有模型的聊天要从已验链上版本选出期望的 commitment。

## 上传与封存字节

- 新版客户端和机器支持[两块并发上传](upload-benchmark.md)。开传或续传后的首个新块单发，确认中的 `next` 必须正好等于该序号加一。机器有余量时附带 `uploadWindow:2`，客户端才会给后续数字块路径加 `?window=2`，最多两块在途。传 `uploadWindow:1` 可强制串行。旧镜像无此声明，旧浏览器也不使用它，均维持单块流程。消息签名、加密和封存格式不变。
- 机器只允许一个通过认证的相邻后块在内存中等前块，最长 15 秒，写盘和摘要始终连续。进度按连续确认显示，最终还要验证签收。失败后保留原会话，按 `resume.next` 续传，遇 429 退避。断线前已发出的块有可能已写入，不能按最后一次页面进度猜测断点。
- 签名消息是 `Selora model upload v1`、LF 和固定字段顺序的紧凑 JSON，依次为 machine、owner、client、nonce、size、params、previous、expires。client 是临时 X25519 公钥。nonce 前 16 字节取自本次机器启动时随机生成的 `/status.uploadEpoch`，后 16 字节由客户端随机生成，均用小写 hex。size 为总字节数，params 为十进制字符串，expires 为 Unix 秒，窗口 24 小时。id 是消息的 SHA-256 小写 hex。POST /upload/start 接收 {manifest,signature} 和可选 recovery，签名为标准 base64。机器核对签名、大小、资源和版本才建会话。已登记会话仍可跨重启续传。新签名尚未送达就遇到重启时须重新预检和签名。新版 start 需要同步的客户端。
- 先验报告绑定的签名公钥和 X25519 公钥。用 X25519 共享秘密、salt 为 id 解码后的 32 字节、info 为 UTF-8 的 `selora/upload/v1`，HKDF-SHA256 导出 32 字节 AES 密钥。POST /upload/{id}/{i} 从 0 顺序发送，Content-Type 为 application/octet-stream，每块明文 4 MiB，末块按声明大小截短。包为 12 字节随机 IV、AES-256-GCM 密文、16 字节标签。附加认证数据为 UTF-8 的 `selora/upload/v1/{id}/{i}`。每次加密重新随机取 IV。绑定序号，机器只接收下一个完整块。每次会话独立，重复 start、重复完成、过期和跨会话包均拒绝。
- POST /upload/{id}/resume 发送空 JSON 对象，返回 next 或已完成的签收信息。机器从暂存密文的完整块恢复，半块由同一位置重新写入。客户端按 4 MiB 重新计算本地前缀。POST /upload/{id}/finish 以 finish 作序号，发送加密的 `SHA256(SHA256(block0) || ... || SHA256(last))`。最多暂存 256 KiB 块摘要。服务器核实参数、旧版 owner 与总量，对新模型解密至匿名 tmpfs，核对全文件、在独立进程生成最多 8 token。成功才签卡、原子提交 result.json、加入模型表。失败 HTTP 422 `model_load_failed` 对应网站 `flow.err.load`，返回受控原因并回收暂存。旧卡没有新增字段，无法据此追认历史试载。
- 出生证固定 `{v,commitment,params,owner,machine,at}`，v 为 1。取紧凑 JSON UTF-8 的 SHA-256 后用 Ed25519 签这 32 字节。GET /card/{commitment} 返回 {card,signature}。完成接口另有 accepted，对 `selora/accepted/v1/{id}/{文件分块总摘要hex}/{出生证签名base64}` 的 UTF-8 直接签名，防止签收时被换成同钱包同参数的另一份出生证。
- dstack 持久加密数据盘用于保护离线块设备和宿主侧读取。机器另外用独立 GetKey 封存根、id 作 salt、`selora/storage/v1` 作 info，HKDF-SHA256 导出每次上传的独立钥匙。解密、解析和重新加密逐块在内存完成，封存 AAD 另用 `selora/storage/v1/{id}/{i}`。副本泄露或封存块被剪接时，未取得应用钥匙者无法直接读出权重或替换块。应用目录中会话清单、出生证、大小和计数等元数据依赖磁盘层保护。启动时核对钱包、出生证、签收和首块，推理前核对全部块及总摘要。
- 两层均不能抵御获准使用相同 KMS 域的恶意升级、进程失陷或整个卷回滚。线上须锁定 KMS 授权、禁用交换、禁用核心转储、核对公开版本历史。明文推理仅使用 Linux tmpfs 的 O_TMPFILE，llama-server 打开 /proc 下的匿名描述符。演练用公开模型，WSL 交换分区未修改。生产入口检测到交换分区会拒绝启动。
- 单文件最多 32 GiB，受主存、显存、磁盘余量和并发预留进一步限制，详见 inference.md。默认同时允许 4 个未完成会话，每会话一次提交一块。HTTP 429 保留状态并退避续传。每 IP 每自然分钟允许 20 次聊天、12 次开传、30 次证明、2400 次块操作和 180 次其他请求。仅信 TCP 对端，代理聚合时共用额度。限流表仅驻留内存。已验收模型及旧版本不会过期。

### 取消与磁盘上限

本地暂停用原请求的 AbortController。明确放弃时，保留会话、等待在途请求返回或中断，用新 signal 调用以下接口。成功再清 IndexedDB。只关闭页面或清本地状态无法取消服务器上的上传。

```js
import { cancel } from './client/upload.js'
await cancel(base, {session, owner, signMessage, policy})
```

POST /upload/{id}/cancel 接收 `{owner,signature}`。签名为原钱包对 `Selora cancel upload v1`、LF 和紧凑 JSON `{machine,owner,id,expires}` 的 Ed25519 签名，顺序固定，标准 base64。已签的 start 不能用于取消。取消等待写块或中断试载，删除该会话所有文件和目录后返回 `{id,canceled:true}`。提交已开始或已封存返回 409，找不到返回 404，签名不符返回 403。取消和失败的 id 在内存留到原过期时间，最多约 16,384 个，满时拒绝新会话。重启换 uploadEpoch 阻止重放。

启动、开传前和每 60 秒扫描过期的未完成会话，跳过在途操作，失败后重试。每份模型和在途会话按全文件 + 每块 28 字节 + 64 KiB 元数据预留。总额默认 `DISK_GIB=100`，文件系统另留 1 GiB，`/status.disk` 给出 reserved 和 limit 字节数。这个上限只管应用预留；文件系统块、快照、外部文件、镜像与日志也占盘。部署时给专卷设实际硬配额、监控剩余空间，建议 80% 告警、90% 停新增上传并核对账目。不得自动删除已签模型。

### 重复权重和空盘恢复

- 同 owner、同完整文件的重复上传返回原卡和原签名，用新会话签发 accepted。JS 返回值的 `restored` 和 `commitment` 可读取，序列化仍仅为 `{card,signature}`。查询链上发行状态时同时检查该卡的 owner、机器与版本。
- 另一 owner，或相同张量但元数据、分词器等全文件内容不同，HTTP 409 `error` 含 `duplicate_model`、commitment、原 card、原 signature 和 accepted。机器对 `selora/duplicate/v1/{id}/{本次文件分块总摘要hex}/{原卡签名base64}` 单独签名。客户端验原卡和该绑定后才抛出含 `e.commitment / e.card / e.signature` 的异常。两种重复均不留第二套密文，不附会 mint。站点须以 commitment 查后端的已确认版本索引，处理未发行、已发行、待确认三种情况。
- 给 upload 传 `onRecovery: record => savePrivately(record)` 单独保管签收记录。原机器身份、空盘时用相同钱包和完整原件，令 `previous:''` 并传 `recovery:record`。核对原卡、全文件签收、owner 以及新试载通过后恢复原卡和旧时间，重新封存。无记录时仍能上传同一原件得到同指纹的新卡。丢失原件且无法解封旧卷时不能恢复。恢复记录不含私钥，不要给发币接口或公开发布。
- `/status.models` 列出全部已封存指纹，`loaded` 只含常驻项，`calls24h[commitment]` 为最近 24 小时内完成并签回执的聊天数，详情见推理文档。
