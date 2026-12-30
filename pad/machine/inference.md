# 推理与回执

入口为 `POST /v1/chat/completions`。浏览器先独立核对硬件证明中的机器公钥，再核对出生证或已登记的模型版本，取得期望的 commitment。客户端不会信任响应自报的密钥和版本。

```js
import { chat } from './client/chat.js'

const result = await chat(base, {
  model: mint,
  messages: [{ role: 'user', content: 'What is 2 + 2?' }],
  max_tokens: 64,
  stream: true
}, { machine, commitment, onDelta: delta => appendText(delta), signal })
```

`model` 可直接填 commitment。浏览器助手默认流式，原始 HTTP 省略 `stream` 则返回 JSON。`onDelta` 的增量尚未验签，界面应当作纯文本暂显。只有 Promise 成功返回的 `{text,receipt,body,finishReason}` 已验签，异常或中断时丢弃暂显内容。签名覆盖下述四个字段，不包含 finishReason、HTTP 元数据、聊天 ID 或客户端显示状态。

## 字节约定

1. 请求摘要为 `hex(SHA256(UTF8(JSON.stringify(body))))`。body 是服务端 JSON 解析后的实际请求对象，保留属性顺序，不追加默认采样值。浏览器助手返回其提交的 body，第三方客户端须保留同一份请求及字段顺序，并用 ECMAScript 的数值和字符转义规则。
2. 回答摘要为 `hex(SHA256(UTF8(text)))`，text 是全部 `delta.content` 的顺序拼接，或普通回答的 `message.content`。不去空格，不改换行。两处 hex 均为小写。
3. 固定顺序串行化 `{commitment,request,answer,at}`，at 是生成结束时的 Unix 整秒。机器直接对这段紧凑 UTF-8 JSON 做 Ed25519 签名，追加标准 base64 字段 `signature`。普通响应在 `X-Selora-Receipt` 头放整张回执 JSON 的 UTF-8 字节的标准 base64。流式响应在最后一条 JSON 事件的顶层 `receipt` 放回执对象，随后发送 `data: [DONE]`。上游异常、超限或缺终止事件均不签发回执。
4. 复验使用 `await verifyReceipt(receipt,{machine,commitment,body,text})`，由 `client/receipt.js` 导出。摘要校验只能证明机器签过该问题与回答，不能独立证明计算过程或本次请求的新鲜度。同一请求的旧回执也能通过，业务需自行约束时间窗口。公开摘要可能暴露可猜测的短问题或短回答。

## 暴露面

- 外层只提供文本聊天和模型清单，机器自身的身份、上传、状态接口独立路由。完整 JSON 上限 32 KiB，其中 messages 紧凑 JSON 上限 16 KiB，1–32 条，每条只接受 system、user 或 assistant 的字符串 content。另接受 `temperature` 0–2、`top_p` 大于 0 且不超过 1、布尔 `stream`、`max_tokens` 或 `max_completion_tokens` 二选一。输出默认 256、最多 512 token，文本再限 64 KiB，单个 SSE 响应最多 1 MiB，推理上下文 2048 token。
- 其余字段全部拒绝，包含 logprobs、top_logprobs、logit_bias、embedding、多候选、工具、图片、模板覆盖、文件输入、缓存和内部槽位。原生模型响应只取文本与 stop/length 结束原因。模型路径、结构、量化、内部错误、推理过程字段、计时和 token 用量均不转发。自然语言输出、行为模式和时延仍可能间接透露信息，输出限额与 IP 限流无法杜绝黑箱蒸馏、训练数据复述或多 IP 查询。聊天内容的传输保密依赖 HTTPS，签名本身不加密聊天。
- [llama.cpp b13805](https://github.com/ggml-org/llama.cpp/blob/b13805/tools/server/README.md) 强制内置 ChatML，禁用 Jinja、Web UI、agent、slots、提示缓存及 RAM 提示归档，不执行上传文件的模板。禁用输出日志，子进程只继承必要的系统路径、动态库路径和 CUDA 可见性配置。内部只监听 127.0.0.1 的 41241–41248，每进程随机 256 位 API 密钥，通过环境传递，另用随机模型别名检查启动结果。仅公开机器端口，不映射内部端口。部署时应保证容器内无不受信任的本机进程，禁用交换及核心转储。推理进程与机器同属可信计算边界，原生 GGUF 解析器仍需跟进安全更新。
- 每个常驻模型一个 llama-server 和一个 Node 监护进程。正常换出和宿主死亡都会断开 IPC，监护进程据此停止自己创建的服务。Linux 读取 vault 提供的匿名 tmpfs 文件，退出后释放描述符。聊天和试载共用串行 FIFO，最多等候 16 个，未设置时 CPU 计算使用两个线程，首台 CPU 镜像按 LLAMA_THREADS 配置为 4 或 8（允许 1–8）。单次请求含排队、解封、加载、生成限 180 秒，其中服务器就绪限 90 秒。取消排队直接返回，运行中的解封逐块检查信号，清理已打开的文件和进程后返回。内核 I/O 或驱动阻塞可能延迟清理。

## 签发前试载与请求数

新模型的 `finish` 在签发前调用 `await pool.trial(size, prepare, cancelSignal)`。调度器先检查容量，腾出槽位后才调用 `prepare(signal)` 解封本次上传。用独立进程执行与聊天相同的设备和模板配置，消息固定为 `Count from one to five.`，temperature 0，非流式最多 8 token。仅接受 HTTP 成功、完整 UTF-8 JSON 不超过 64 KiB、别名一致、一个非空 assistant 文本、结束原因 stop 或 length，且 [completion_tokens](https://github.com/ggml-org/llama.cpp/blob/b13805/tools/server/server-task.cpp#L348-L355) 为 1–8 的整数。试载成功后也立即回收进程与匿名文件，不进入常驻缓存。失败以 HTTP 422 和 `model_load_failed` 区分容量、队列、加载、生成、超时或取消，使用预设消息，不回传原生错误、路径和生成文本。成功仅表示这次检查能生成文本，不验证答案质量、其他提示或未来版本。已有出生证不能据此追溯认定通过试载。

`GET /status` 的 `calls24h` 是按 commitment 分组的计数对象。通过 mint 的请求归入实际使用的版本。机器完成上游生成、签发回执并结束响应才加一，无法据此确认用户已收到或验签。试载、拒绝、上游断流和签发前取消均不计。仅保存位于 `(当前时刻 − 86400000 毫秒, 当前时刻]` 的完成时间戳，查询或写入该模型时惰性清理。已登记但无调用的模型为 0，进程重启归零。此统计不含问题、回答、钱包、IP 或请求摘要。

## 设备与换出

无显卡镜像默认 `INFERENCE_DEVICE=cpu`，不含 CUDA。旧双路径镜像默认 `INFERENCE_DEVICE=auto`，启动时使用支持 CUDA 和 CPU 的 `/opt/cuda/llama-server --list-devices`，按固定版的[清单格式](https://github.com/ggml-org/llama.cpp/blob/b13805/common/arg.cpp#L1122-L1143)选择 CUDA0，空清单走 CPU。自动模式探测到显卡时强制 NVIDIA 证明，显式证明开关与设备冲突时拒绝启动。探测超时 15 秒、执行失败、无法解析或显存不足均拒绝启动。CPU 模板固定 `cpu`，直接用独立的 `/opt/llama/llama-server --device none -ngl 0`。H100 生产部署固定 `cuda`，无 CUDA0 拒绝启动。仅向容器暴露经批准的一张卡。

- CUDA 使用 `--device CUDA0 -ngl all --split-mode none --fit off`，请求全部可卸载层，不允许自动缩小到部分层。启动显存预算取初始 CUDA0 空闲量减 4 GiB 和可选的 `VRAM_GIB` 两者较小值，单位为 GiB。`/status.device` 返回 cpu 或 cuda，`vramBudget` 为预算字节数，CPU 为 0。
- 模型按最近成功装入或使用的次序排列。新模型装入前检查槽位、主存、显存预算和当前 GPU 空闲量，逐个回收最久未用的模型并等进程退出。不能满足时拒绝装入。装入后重测显存，空闲量未下降、低于预留或计入新模型后超预算均关闭进程。实际记账取装入前后空闲量差值与下述估计值的大者。单卡专用，外部任务同时占用或释放显存会干扰差值。这项检查用于运行调度，不能证明每个算子的位置或 GPU 身份。设备信任见 [attestation.md](attestation.md)。
- CPU 进程在 Linux 通过 `/usr/bin/prlimit --as` 将虚拟地址空间硬限在单份主存预算。CUDA 会预留大块虚拟地址，因此 GPU 进程主存由容器 `mem_limit` 硬限制，监护进程还每 200 毫秒读取进程 RSS，超出单份主存预算即终止。采样无法防止瞬时峰值，cgroup 达限可能终止整个服务。显存按预算准入和复核，实际分配受物理设备容量限制，普通 CUDA 进程未获得独立显存硬配额。正式放行前检查 cgroup 的 `memory.max`、禁用 swap、容器 OOM 恢复及 GPU 失联拒绝服务行为。

### 本机 CUDA 实测

在 `pad/machine` 执行下列 WSL 命令。第一条校验并解压官方 CUDA 12.8 两包，第二条用本机 41249 测原生解码，第三条在实际推理池以随机测试签名钥匙、测试指纹和本机文件检查试载与两种回执。两项都只读原 GGUF，不复制权重。复测要避免其他显卡任务。

```bash
.cache/linux/node tools/cuda.mjs
.cache/linux/node tools/cuda-bench.mjs
SELORA_CUDA_SMOKE=1 .cache/linux/node --test test/inference.test.mjs
```

WSL Ubuntu 24.04、4070 Ti、驱动 610.88、b13805，`models/SeloraX1.0/weights/selorax-1.0.gguf` 共 986,045,568 字节。ChatML，单槽、上下文 2048，temperature 0，固定中文提示。29/29 层上卡，启动到可用约 7.93 秒。3 次各生成 128 token，原生 timings.predicted_per_second 分别为 302.03、265.68、310.31，中位 302.03 token/s。含请求和预填充、不含启动的总速分别为 259.04、252.42、300.17 token/s。

整卡每 100 毫秒采样，共 118 个读数，基线 1,736 MiB，加载后和采样峰值 2,959 MiB，增量 1,223 MiB。CUDA0 模型、KV、计算缓冲依次为 934.70、56、11.50 MiB。增量含运行时和桌面波动，不能等同于进程独占值。细节在 `.cache/cuda-bench.json`。WSL 的另一进程用 CUDA 清单查询时，加载前后均显示 11,034 MiB 空闲。为避免把未卸载误判为加载失败，单卡 WSL 另取 nvidia-smi 整卡空闲量，与 CUDA 报值取较小者。实际进程池从 10,259 降至 9,036 MiB，试载和 JSON/SSE 回执通过，工作进程 RSS 峰值约 1,290 MiB。H100 Linux 路径仍依赖驱动返回可信的空闲量，若机密模式下读数不变，会拒绝试载，需现场确认。

## 内存与实测

主存预留 2 GiB 给系统、上传和宿主。单份主存估计为 `ceil(1.2 × GGUF 字节数) + 768 MiB`，包含 tmpfs、运行时、缓存和监护进程等余量。CUDA 另计单份显存 `ceil(1.2 × GGUF 字节数) + 2 GiB`，包括权重、上下文、缓冲和驱动余量。常驻最多 8 个，单文件上限取主存、显存可容纳的文件量、32 GiB 及磁盘余量的最小值。实际可上传量查 `GET /status` 的 maxBytes。仅 CPU 且磁盘充足时，8 GiB 和 16 GiB 机器分别可传约 4.375 GiB 和 11.04 GiB。

| 参数规模 | 假设 GGUF 大小 | 单份预算估计 | 8 GiB 常驻估计 | 16 GiB 常驻估计 |
|---|---:|---:|---:|---:|
| 10 亿，约 4 位量化 | 0.65 GiB | 1.53 GiB | 3 | 8 |
| 20 亿，约 4 位量化 | 1.30 GiB | 2.31 GiB | 2 | 6 |
| 10 亿，约 16 位 | 1.90 GiB | 3.03 GiB | 1 | 4 |
| 20 亿，约 16 位 | 3.80 GiB | 5.31 GiB | 1 | 2 |

### 单卡 H100 容量与速度估计，未上真机

按 [NVIDIA H100 SXM 官方规格](https://www.nvidia.com/en-us/data-center/h100/#specifications) 的 80 GB、3.35 TB/s 计算，假设实际可见空闲量足以留下 4 GiB 余量后仍有 72 GiB 预算，容器主存 96 GiB。下表是稠密模型、约 4 位量化、上下文 2048、单请求热解码的规划估计。同规格常驻数取 8 个槽位、94 GiB 主存预算和 72 GiB 显存预算各自能容纳份数的最小值。15 亿档参考本地 [Qwen2.5-1.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) 文件 1,117,320,736 字节，其余两档是文件大小假设。

| 参数规模 | GGUF | 每份主存 | 每份显存 | 同规格常驻 | 每秒生成 token |
|---|---:|---:|---:|---:|---:|
| 15 亿 | 1.04 GiB | 2.00 GiB | 3.25 GiB | 8 个 | 231–462 |
| 70 亿 | 4.50 GiB | 6.15 GiB | 7.40 GiB | 8 个 | 114–228 |
| 300 亿 | 18.00 GiB | 22.35 GiB | 23.60 GiB | 3 个 | 38–77 |

估算假设每生成一个 token 从显存读取一遍权重，`秒/token ≈ 文件字节数 ÷ (3.35 × 10¹² × 有效带宽比例) + 固定开销秒数`。低速端假设带宽利用率 25%、另耗时 3 毫秒，高速端取 50% 和 1.5 毫秒。利用率和固定开销为工程假设，包含量化处理、内核调度、采样与通信的影响，未用这台机器实测校准。区间不含排队、解封、装载和提示预填充。不同卡型、机密计算模式、长上下文、MoE、KV 布局和量化格式都可能显著改变结果。实际每份显存高于 24 GiB 时，300 亿档在 72 GiB 预算内最多 2 份。常驻数与并发数分开计算，当前仅串行生成。

真机验收先核对卡型、可用显存与机密模式。针对每档记录 GGUF 字节数、冷首 token、热解码、进程 RSS、容器内存峰值、装载前后 CUDA 空闲显存和换出恢复。固定一段输入，首轮预热后执行至少三轮相同长度生成，单独记录输出 token 数和解码耗时。检查已满时再请求新模型只换出最久未使用的进程，切回旧模型后回执仍能验证。生产代理不返回计时和 token 明细，单机测量须在隔离验收环境用公开模型直连受控推理进程。

在 `pad/machine` 运行 `node test/inference.test.mjs` 可复跑内存模拟测试。配置 `SELORA_CPU_SMOKE=1` 后同一命令还使用 Windows 的 `.cache/llama/llama-server.exe` 或 Linux 的 `.cache/linux/llama-server` 与 `.cache/smol.gguf` 进行独立 CPU 冒烟，需独占 41241。该项直接读取公开模型，使用临时签名钥匙、测试 commitment 和内存 HTTP 外壳，只验证真实推理、鉴权和回执。它不覆盖上传、解封与外部网络，端到端结果见任务回执。

Windows 本地实测 b13805，SmolLM2-135M-Instruct-Q4_K_M，105454432 字节，temperature 0，最多 16 token。监护版首次写出 21.660 秒、完整流式 70.384 秒，随后复用非流式 0.722 秒。两次各 45 个 Unicode 码点，热请求约 62.3 字符/秒。早期直接启动的同模型两次总时长分别为 23.815 秒和 3.866 秒。期间存在并行负载，不能外推至 10 亿、20 亿参数或云端机器。未实测目标云机。
