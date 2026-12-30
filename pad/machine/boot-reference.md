# dstack 0.6.9 首台 CPU 机启动基线

首台 prod9 的四项 OS 测量全部复现。结合批准的 v2 清单、App ID 和实例 ID，七项合成值为 `fd12c1e547a3572c6f2321fb328582cac4b7ca11855204df42f60ea437b60437`。**本次实例 ID 来自允许读取的公开证明，虚拟硬件兼容配置由比对筛出。** 正式登记前还要从独立的订单、运维记录或受信管理渠道核实这两项。只拿一份 OS 镜像，无法推出任意应用或实例的完整基线。

## 输入与出处

用 [dstack OS 0.6.9 发布页](https://github.com/Dstack-TEE/dstack/releases/tag/os-v0.6.9)的 [公开镜像](https://github.com/Dstack-TEE/dstack/releases/download/os-v0.6.9/dstack-0.6.9.tar.gz)和 [v0.6.9 源码](https://codeload.github.com/Dstack-TEE/dstack/tar.gz/refs/tags/v0.6.9)。归档保存在本地缓存，复算不请求目标机、云控制面或证书服务。本次以官方发布物为信任起点，未另行重建 OS 或验证 GitHub 构建证明。首次使用须从可信渠道审核来源和摘要，下载变动时先查原因。

| 路径（相对 pad/machine） | SHA-256 |
|---|---|
| `.cache/os-v0.6.9.tar.gz`，669,546,224 B | `473ffb99d7673c4aa03c87f9ff392acec39a99a26043fc778a4c0b2131f9a012` |
| `.cache/dstack/dstack.tar.gz` | `505e966342e536302cc42f811cd4c83e9ea202f730909c993dd26cf2734dd335` |
| OS 内的 `sha256sum.txt`，即 OS image hash | `ab7d37e4c0b16cad5131c564787ff17c68d7fa4581d05e1ab1ccbda4d9da77e0` |

在 WSL Ubuntu 24.04 运行，需 Rust/Cargo、C/C++ 工具链、protoc、Node 24、tar、sha256sum。本机预备工具在 `.cache/dstack/rust/bin` 和 `.cache/linux`，已缓存 Cargo 依赖时可设 `CARGO_NET_OFFLINE=true`。空缓存首次需按锁文件获取依赖。脚本每次单独解包，保留计算目录，最多 2 个编译任务。

```bash
cd /mnt/g/Build/Selora/pad/machine
set -euo pipefail
export PATH="$PWD/.cache/linux:$PATH"
work=$(mktemp -d "$PWD/.cache/check-XXXXXX")
bash tools/boot-reference.sh tools/fixtures/prod9-vm.json > "$work/tdx.json"
cmp "$work/tdx.json" tools/fixtures/prod9-reference.json
node tools/boot-config.mjs "$work/tdx.json" tools/fixtures/app-compose-selora-cpu-1.v2.json \
  b5c5c88bc45d89ae20c014fe1f72888cfa44d1e11ba13b0ece39ce4e57ae5973 \
  ad9280fe239c32709cc851b1745642615d0265f9 9a9280c721db8d02992cf0956a1c31ef29eed4e6 > "$work/boot.txt"
node tools/boot-hash.mjs "$work/boot.txt"
```

`cmp` 只用于复现本次结果。换机时必须使用经独立审核的输入重新计算。脚本不校验输入文件的签发人，不能拿待验机的寄存器替换第一步输出。运行前按 [清单规则](phala-compose.md)核对自有字段、KMS 公钥、脚本哈希和平台字段，审核过的清单原文摘要作为独立参数传入。

## 计算方法与范围

1. [boot-reference.sh](tools/boot-reference.sh) 校验两份归档、OS 清单和其中 9 个文件。在源码临时副本为 `dstack-mr` 加入[只读入口](tools/boot-reference.rs)。该版本直接用[官方 TDX 库](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-mr/src/tdx.rs)，不依赖其他版本的命令行选项。
2. 校验 `measurement.tdx.cbor`，从固件、内核和 initrd 等原件重算并逐字节比对。按[虚拟机配置](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/vmm/src/app/mr_config.rs)和 [QEMU 配置规则](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/crates/qemu-acpi/src/profile.rs)生成预期 ACPI 摘要。计算过程不导入真机事件或任何待比较的 MR 数值。单配置再从镜像目录直接算一次并断言两种结果相同。
3. 输入整机 8 核、17,179,869,184 B，单网卡、无 GPU。容器的 13 GiB 和系统可见内存都不能替代整机规格。用 [24 组配置](tools/fixtures/vm-profiles33.json)替代命令第一步的单配置会输出 JSON Lines。6 组 QEMU 兼容配置分别组合热插拔和大页开关，只有 [8.0.0 兼容配置](tools/fixtures/prod9-vm.json)的 `hotplug_off=false`、`hugepages=false` 与给定四项全符。该结果不能证明宿主实际运行的 QEMU 小版本。生产应先独立核准配置，禁止自动挑选与待验结果相符的配置作为信任依据。
4. [boot-config.mjs](tools/boot-config.mjs) 按 [MrConfigV3](https://github.com/Dstack-TEE/dstack/blob/v0.6.9/dstack/dstack-types/src/mr_config.rs) 编码固定类型的 JCS 对象，含 app_id、compose_hash、空 init_script_hashes、instance_id、key_provider、key_provider_id 和 version。MRCONFIGID 按字节拼接 03、域分隔符 `dstack-mr-config-v3:` 加一个零字节及上述 JSON 的 SHA-256、15 个零字节。此例 MROWNER 与 MROWNERCONFIG 各 48 个零字节。仅覆盖当前 CPU manifest v3 的这组假设。更换 KMS、epoch 策略、初始化脚本、机型或 manifest 时重新审核。
5. [boot-hash.mjs](tools/boot-hash.mjs) 按下列顺序解码 7 个 48 B 字段，拼接后做 SHA-256，对应此版报告的字节区间 `[184,520)`。RTMR3 另按事件日志验证。原地更新即便保留 App ID 和公钥，只要清单变了也要重新计算并核验。

```text
MRTD=2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70
MRCONFIGID=039f9c542fd6c123cee5431a8fa2666f57d88356ea5ccc16518ab8e8defaa2aafe000000000000000000000000000000
MROWNER=000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
MROWNERCONFIG=000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
RTMR0=ec216f1d1d591468ff4741b9b192f016b26d3f90303bfa9dbb97557273853183981f21a4bcb3ae908247538d371ad072
RTMR1=2dd7858dc7b3bc59fff0ea4fa10d0a5393241e1e2e102def460acb3d69bf45e81bc02c0f4ec553bd44a7a31be3b7a8d2
RTMR2=362e7c0abb4ab7f08b59411caa0a3fff2685f93a2107d2918935eaf88c3b2a19b6df536217a0228e92ae7e88650d2248
```

本轮只做离线重算和回归。生产还须复核 Intel 证明链、TCB、KMS 根、公钥及 epoch、镜像构建来源、绑定应用及当前 nonce，见[验机说明](attestation.md)。
