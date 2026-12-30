# 任务 17 · 五币逐字段对账

时间 2026-12-29T18:56:41.372Z。含对账共 59 次只读公共主网 RPC，最小间隔 526 ms，耗时 46 秒。

冷查次数不含额外对账。每个币随后立即重复查询一次。池子以同一 slot 的金库与池账户复算，买入价格影响不含费用。创建者卖出与开盘交易均为样本。历史市值属于公开行情，链上只核 mint 存在性，两个来源的市值口径和时间可能不同。null 表示未取得，权限以 Enabled 为准。

| 币 | 冷查 RPC | 冷查行情 | 热查新增 |
|---|---|---|---|
| neet | 9 | 6 | 0 |
| CATE | 8 | 7 | 0 |
| ANSEM | 11 | 7 | 0 |
| Buttcoin | 12 | 6 | 0 |
| mihao | 11 | 6 | 0 |

## neet · [Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump](https://solscan.io/token/Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump)

原始账户复读 slot 487502645。发行快照 slot 487502519，储备快照 slot 487502524。

| 字段 | inspect | 参照 | 结论 |
| --- | --- | --- | --- |
| 创建交易 | [3vyALKccSMjRnHLmg8YXeEoPTn5NuXC9BfQsKp9bv4njwzMkrEhDoQ4FJWwDJ5xMmwPHMz8ZnYjbfbcnysKBWzmk](https://solscan.io/tx/3vyALKccSMjRnHLmg8YXeEoPTn5NuXC9BfQsKp9bv4njwzMkrEhDoQ4FJWwDJ5xMmwPHMz8ZnYjbfbcnysKBWzmk) | 336133496 | 已读链 |
| 创建时间 | 2025-04-27T00:31:59.000Z | 2025-04-27T00:31:59.000Z | 一致 |
| 创建者 | [ESoMiyuJ1ksL5L99LjYCcwjt7XR2B7hdn6mkbBDFbadV](https://solscan.io/account/ESoMiyuJ1ksL5L99LjYCcwjt7XR2B7hdn6mkbBDFbadV) | 创建交易包含该地址 | 已解创建指令 |
| 发行平台 | pump.fun | pump.fun | 一致 |
| 供应原子单位（同 slot） | 999744832281176 | 999744832281176 | 一致 |
| 供应原子单位（独立复读） | 999744832281176 | 999744832281176 | 一致 |
| 小数位 | 6 | 6 | 一致 |
| Token 程序 | TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA | TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA | 一致 |
| mintAuthority | null | null | 一致 |
| mintAuthorityEnabled | false | false | 一致 |
| freezeAuthority | null | null | 一致 |
| freezeAuthorityEnabled | false | false | 一致 |
| 扩展 | [] | [] | 一致 |
| 元数据可改 | false | false | 一致 |
| 前 20 持仓 | 20 | 20 个 ATA 数量相同 | 见明细 |
| 持仓筛选 | 100 名候选 | 2 个已识别地址排除 | 金库检查 slot 487502521 |
| 前 10 占比 % | 17.69026008 | 17.69026008 | 独立 ATA 合计除以查询时供应 |
| 持有人数 | 37376 | 37376 | Jupiter 两个索引，未全链枚举 |
| 创建者持有原子单位 | 130451689 | 130451689 | 一致 |
| 创建者卖出枚数 | 1837383.802231 | 4 笔，首笔链上余额差 null | 索引样本，非全量 |
| 池子 | 5wNu5QhdpRGrL37ffcd6TMMqZugQgxwafgz477rShtHy | 5wNu5QhdpRGrL37ffcd6TMMqZugQgxwafgz477rShtHy | 一致 |
| 池型 | PumpSwap | PumpSwap | 一致 |
| 有效代币储备原子单位 | 22236604683503 | 22236604683503 | 一致 |
| 有效 SOL 储备 lamports | 12106043589412 | 12106043589412 | 一致 |
| LP mint | 2S9Rer3F5xp255qki6tB1M1NBALxju1rYz37xnRbJbAo | 2S9Rer3F5xp255qki6tB1M1NBALxju1rYz37xnRbJbAo | 一致 |
| LP 全部销毁 | false | false | 一致 |
| LP 销毁比例 % | 99.99960355 | 99.99960355 | 一致 |
| 买入 1 SOL 价格影响 % | 0.00825965 | 0.00825965 | 一致 |
| 买入 10 SOL 价格影响 % | 0.08253519 | 0.08253519 | 一致 |
| 买入 100 SOL 价格影响 % | 0.81926629 | 0.81926629 | 一致 |
| 开盘买方数 | 3 | 3 | 读到 3 笔，窗口 336133496 |
| 开盘买入占现供应 % | 2.53741847 | 2.53741847 | 3/3 笔余额增量相符 |
| 同源资金 | null | null | Jupiter 路径，无法据此认定同一人 |
| 历史币数 | 0 | 0 | 见下方历史币 mint 和市值 |

持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。

| 排名 | 公开持有人 | 索引 | 链上 ATA | 核对 |
| --- | --- | --- | --- | --- |
| 1 | [Ge4p7K2p55poDvu5ZxK5RJVUAj5WZXyY8iioARdgh1sq](https://solscan.io/account/Ge4p7K2p55poDvu5ZxK5RJVUAj5WZXyY8iioARdgh1sq) | 58340110731325 | 58340110731325 | 一致 |
| 2 | [Au1GUWfcadx7jMzhsg6gHGUgViYJrnPfL1vbdqnvLK4i](https://solscan.io/account/Au1GUWfcadx7jMzhsg6gHGUgViYJrnPfL1vbdqnvLK4i) | 25455671916567 | 25455671916567 | 一致 |
| 3 | [BuqfibGhYr5PHnjupvHSU7uScH3XwUZBw9BQeUDXooTi](https://solscan.io/account/BuqfibGhYr5PHnjupvHSU7uScH3XwUZBw9BQeUDXooTi) | 16104168731281 | 16104168731281 | 一致 |
| 4 | [AH39BneW9UeWxQysUcwogQrYFdPvJuRVZ5w4ccq9SKfL](https://solscan.io/account/AH39BneW9UeWxQysUcwogQrYFdPvJuRVZ5w4ccq9SKfL) | 15010555681047 | 15010555681047 | 一致 |
| 5 | [AoqwQGSKkquSvkDyhBXVaec9rmFGqThvLPvchFx8u6Fo](https://solscan.io/account/AoqwQGSKkquSvkDyhBXVaec9rmFGqThvLPvchFx8u6Fo) | 11681670901234 | 11681670901234 | 一致 |
| 6 | [8fR8rFuNvKg9Y2B19nwei9W9xRY3ViD3bhyLytD1V8CM](https://solscan.io/account/8fR8rFuNvKg9Y2B19nwei9W9xRY3ViD3bhyLytD1V8CM) | 10149140978314 | 10149140978314 | 一致 |
| 7 | [4vZ66F2Rv7y9o97ebS1opSmUBYKGgjcuFU58Z1f5jdMt](https://solscan.io/account/4vZ66F2Rv7y9o97ebS1opSmUBYKGgjcuFU58Z1f5jdMt) | 10089678413842 | 10089678413842 | 一致 |
| 8 | [DBgdDW1kD8mJZ68qESDP528Q7xNnKfySLhRV6BQ7JDuS](https://solscan.io/account/DBgdDW1kD8mJZ68qESDP528Q7xNnKfySLhRV6BQ7JDuS) | 10012488529158 | 10012488529158 | 一致 |
| 9 | [H6K1Nu1tbE3WAsGiy7zHNaxQAxhfH3amD9CiZ4aV5Psc](https://solscan.io/account/H6K1Nu1tbE3WAsGiy7zHNaxQAxhfH3amD9CiZ4aV5Psc) | 10009672189093 | 10009672189093 | 一致 |
| 10 | [GNDrkTazhTV3H5yEDeDFo8dMgFjYuT9BC8feQuL8DTCp](https://solscan.io/account/GNDrkTazhTV3H5yEDeDFo8dMgFjYuT9BC8feQuL8DTCp) | 10004302911057 | 10004302911057 | 一致 |
| 11 | [9hbpTGp1BdnmvnEfgfbuHD1yXj6Q4F327qGDZ1P2AQ5b](https://solscan.io/account/9hbpTGp1BdnmvnEfgfbuHD1yXj6Q4F327qGDZ1P2AQ5b) | 10000934147192 | 10000934147192 | 一致 |
| 12 | [5ZJSx9xaTB75drnc2sJtwNknuvJBoi8tghjimMVUcHM1](https://solscan.io/account/5ZJSx9xaTB75drnc2sJtwNknuvJBoi8tghjimMVUcHM1) | 10000933289060 | 10000933289060 | 一致 |
| 13 | [BuiPM9sK5PwWTj4xqzBDXRyehuKu1Qx8qyT4shG4QUP7](https://solscan.io/account/BuiPM9sK5PwWTj4xqzBDXRyehuKu1Qx8qyT4shG4QUP7) | 9550895395890 | 9550895395890 | 一致 |
| 14 | [Bffb9BvS2L8uwRH3DaHg5AAWSyfrEQBCnGW8kMTfigS3](https://solscan.io/account/Bffb9BvS2L8uwRH3DaHg5AAWSyfrEQBCnGW8kMTfigS3) | 8391247008377 | 8391247008377 | 一致 |
| 15 | [65GVtFLEM2pVyfoTmmtSyoCZJzmn1T4nF2wBxHUky528](https://solscan.io/account/65GVtFLEM2pVyfoTmmtSyoCZJzmn1T4nF2wBxHUky528) | 8213565250409 | 8213565250409 | 一致 |
| 16 | [DDidJFA6HHaRJLYXr4cLwWMQcGsw2WYxwWMGzD4H5VqQ](https://solscan.io/account/DDidJFA6HHaRJLYXr4cLwWMQcGsw2WYxwWMGzD4H5VqQ) | 8065153727289 | 8065153727289 | 一致 |
| 17 | [6e7izEVmBP9vUyC4Y3YRFxDNg6Qge9n7FJVJ5KTgG9fF](https://solscan.io/account/6e7izEVmBP9vUyC4Y3YRFxDNg6Qge9n7FJVJ5KTgG9fF) | 8002804464140 | 8002804464140 | 一致 |
| 18 | [4SuQhLSTmaJb8gpV6gWaUPqfQK66zw6dPcPv4qr4DDUA](https://solscan.io/account/4SuQhLSTmaJb8gpV6gWaUPqfQK66zw6dPcPv4qr4DDUA) | 7929878096720 | 7929878096720 | 一致 |
| 19 | [12iCnE9B9avUKjQN57TQagrsFTjizWa9ysjC2nGJBpJt](https://solscan.io/account/12iCnE9B9avUKjQN57TQagrsFTjizWa9ysjC2nGJBpJt) | 7679908362902 | 7679908362902 | 一致 |
| 20 | [3XNr6pksZXYUrhbeBq1WSUK5g1utpF86RYFkhjFc89np](https://solscan.io/account/3XNr6pksZXYUrhbeBq1WSUK5g1utpF86RYFkhjFc89np) | 6500598340875 | 6500598340875 | 一致 |

| 开盘买入 | slot | 原子单位 | 链上净增 |
| --- | --- | --- | --- |
| [3vyALKccSMjRnHLmg8YXeEoPTn5NuXC9BfQsKp9bv4njwzMkrEhDoQ4FJWwDJ5xMmwPHMz8ZnYjbfbcnysKBWzmk](https://solscan.io/tx/3vyALKccSMjRnHLmg8YXeEoPTn5NuXC9BfQsKp9bv4njwzMkrEhDoQ4FJWwDJ5xMmwPHMz8ZnYjbfbcnysKBWzmk) | 336133496 | 1767710031775 | 1767710031775 |
| [215UZbfvnmbCzHWR19ha8ioREU1Tqz7CrkTVdPwBYLuZqHLHqHvKVfds9Ar9Vxu3fNYZXEauMPYqtJPLtSu9EwWS](https://solscan.io/tx/215UZbfvnmbCzHWR19ha8ioREU1Tqz7CrkTVdPwBYLuZqHLHqHvKVfds9Ar9Vxu3fNYZXEauMPYqtJPLtSu9EwWS) | 336133496 | 3600000000000 | 3600000000000 |
| [4AhFGtG5Ey1xyVHnCaid633cW8DzjwMMrKyhHrxmCqGnDLL2jjbxJTFCxVrfmnZdHBwbC4bbZPJvLe1BRTba8aRH](https://solscan.io/tx/4AhFGtG5Ey1xyVHnCaid633cW8DzjwMMrKyhHrxmCqGnDLL2jjbxJTFCxVrfmnZdHBwbC4bbZPJvLe1BRTba8aRH) | 336133496 | 20000000000000 | 20000000000000 |

卖出抽样 [3jXjKCYnE4L3QoWqk1GKqBWhZ1E6WUpD5h2KQMzUpmPn59AcH5hne5hpDL5mSYJP1fRTant47cqweZCuw5wBGhjk](https://solscan.io/tx/3jXjKCYnE4L3QoWqk1GKqBWhZ1E6WUpD5h2KQMzUpmPn59AcH5hne5hpDL5mSYJP1fRTant47cqweZCuw5wBGhjk)

## CATE · [Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump](https://solscan.io/token/Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump)

原始账户复读 slot 487502650。发行快照 slot 487502526，储备快照 slot 487502545。

| 字段 | inspect | 参照 | 结论 |
| --- | --- | --- | --- |
| 创建交易 | [3rsnamo2om28bvC8eEn5URusvjjWcL3Va2LFpGYnRskeeTgqy5f8w8ZaGmQVf5r4Jm6G5qNjM6EnYnhRg5pm6pP4](https://solscan.io/tx/3rsnamo2om28bvC8eEn5URusvjjWcL3Va2LFpGYnRskeeTgqy5f8w8ZaGmQVf5r4Jm6G5qNjM6EnYnhRg5pm6pP4) | 435366376 | 已读链 |
| 创建时间 | 2026-07-26T16:24:38.000Z | 2026-07-26T16:24:38.000Z | 一致 |
| 创建者 | [D9gQ6RhKEpnobPBUdWY5bPQt2p3zGk3iVz6ChpUi2ArA](https://solscan.io/account/D9gQ6RhKEpnobPBUdWY5bPQt2p3zGk3iVz6ChpUi2ArA) | 创建交易包含该地址 | 已解创建指令 |
| 发行平台 | pump.fun | pump.fun | 一致 |
| 供应原子单位（同 slot） | 964137727602913 | 964137727602913 | 一致 |
| 供应原子单位（独立复读） | 964137727602913 | 964137727602913 | 一致 |
| 小数位 | 6 | 6 | 一致 |
| Token 程序 | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | 一致 |
| mintAuthority | null | null | 一致 |
| mintAuthorityEnabled | false | false | 一致 |
| freezeAuthority | null | null | 一致 |
| freezeAuthorityEnabled | false | false | 一致 |
| 扩展 | ["metadataPointer","tokenMetadata"] | ["metadataPointer","tokenMetadata"] | 一致 |
| 元数据可改 | false | false | 一致 |
| 前 20 持仓 | 20 | 20 个 ATA 数量相同 | 见明细 |
| 持仓筛选 | 100 名候选 | 2 个已识别地址排除 | 金库检查 slot 487502527 |
| 前 10 占比 % | 16.3534873 | 16.3534873 | 独立 ATA 合计除以查询时供应 |
| 持有人数 | 142059 | 142059 | Jupiter 两个索引，未全链枚举 |
| 创建者持有原子单位 | 1143231649 | 1143231649 | 一致 |
| 创建者卖出枚数 | 96972586.47244 | 39 笔，首笔链上余额差 null | 索引样本，非全量 |
| 池子 | HMzvsEEmtzHhvZNw9uwbaG85HCTmFnkbhzUx16cy7ca3 | HMzvsEEmtzHhvZNw9uwbaG85HCTmFnkbhzUx16cy7ca3 | 一致 |
| 池型 | PumpSwap | PumpSwap | 一致 |
| 有效代币储备原子单位 | 34198215044235 | 34198215044235 | 一致 |
| 有效 SOL 储备 lamports | 10217123458282 | 10217123458282 | 一致 |
| LP mint | 6MaxqXYizZuiHCBgyyCmzZu3MnTdVKambp49fagb7VQw | 6MaxqXYizZuiHCBgyyCmzZu3MnTdVKambp49fagb7VQw | 一致 |
| LP 全部销毁 | false | false | 一致 |
| LP 销毁比例 % | 99.99946402 | 99.99946402 | 一致 |
| 买入 1 SOL 价格影响 % | 0.00978653 | 0.00978653 | 一致 |
| 买入 10 SOL 价格影响 % | 0.0977792 | 0.0977792 | 一致 |
| 买入 100 SOL 价格影响 % | 0.96926242 | 0.96926242 | 一致 |
| 开盘买方数 | 1 | 1 | 读到 2 笔，窗口 435366376 |
| 开盘买入占现供应 % | 10.0036992 | 10.0036992 | 1/1 笔余额增量相符 |
| 同源资金 | null | null | Jupiter 路径，无法据此认定同一人 |
| 历史币数 | 23 | 23 | 见下方历史币 mint 和市值 |

持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。

| 排名 | 公开持有人 | 索引 | 链上 ATA | 核对 |
| --- | --- | --- | --- | --- |
| 1 | [HDixbrzwwLXczhDBk1JVrurPQsuLE8FUKnW2pucSXN3o](https://solscan.io/account/HDixbrzwwLXczhDBk1JVrurPQsuLE8FUKnW2pucSXN3o) | 27902132956968 | 27902132956968 | 一致 |
| 2 | [2M2vLX34LXMg24dMEnjWHvRXS1tshpEDRWzmXgV8ENNZ](https://solscan.io/account/2M2vLX34LXMg24dMEnjWHvRXS1tshpEDRWzmXgV8ENNZ) | 23732139604912 | 23732139604912 | 一致 |
| 3 | [9y4poQCnxVTv5wGiKukK5QpqMGdyAVtgVYNAhnDoKaqL](https://solscan.io/account/9y4poQCnxVTv5wGiKukK5QpqMGdyAVtgVYNAhnDoKaqL) | 16878645365863 | 16878645365863 | 一致 |
| 4 | [8mNan2EaGGQtZdKba9Vfw3W3oYF9UQFJdd2gkbwpRMqi](https://solscan.io/account/8mNan2EaGGQtZdKba9Vfw3W3oYF9UQFJdd2gkbwpRMqi) | 15000000000000 | 15000000000000 | 一致 |
| 5 | [BoUMHGeCzmWfdugpEC992DkfBt2Ai9Gonzy3nRJCZuWe](https://solscan.io/account/BoUMHGeCzmWfdugpEC992DkfBt2Ai9Gonzy3nRJCZuWe) | 15000000000000 | 15000000000000 | 一致 |
| 6 | [2xUbYAVq1oJGj45d6JjnaYHAke3NQecUcqWvvVbwmYw8](https://solscan.io/account/2xUbYAVq1oJGj45d6JjnaYHAke3NQecUcqWvvVbwmYw8) | 14698082381321 | 14698082381321 | 一致 |
| 7 | [EVqxB3F6iUBeWsTpBFQqWwxpqUS8s4NrzgxBvQ2VRbTq](https://solscan.io/account/EVqxB3F6iUBeWsTpBFQqWwxpqUS8s4NrzgxBvQ2VRbTq) | 11705597137560 | 11705597137560 | 一致 |
| 8 | [F9u8GMbcCBZEi9DQ5utEVWW1J4tgXMU4rJrnyPFA1XSR](https://solscan.io/account/F9u8GMbcCBZEi9DQ5utEVWW1J4tgXMU4rJrnyPFA1XSR) | 11537886126023 | 11537886126023 | 一致 |
| 9 | [3DpX6paJJnfPnAowaFznNBkrhcfDsag1Dc7vFtxs4M4v](https://solscan.io/account/3DpX6paJJnfPnAowaFznNBkrhcfDsag1Dc7vFtxs4M4v) | 11095048911887 | 11095048911887 | 一致 |
| 10 | [3Yfh7KG8PHxZmjp2wx7c74sxTCfmgp5fnWdvbUKj2ggx](https://solscan.io/account/3Yfh7KG8PHxZmjp2wx7c74sxTCfmgp5fnWdvbUKj2ggx) | 10120608339672 | 10120608339672 | 一致 |
| 11 | [FvRKx98tsAzZxRXsSypdKVR4a1FGnBSiEed55udkn1pk](https://solscan.io/account/FvRKx98tsAzZxRXsSypdKVR4a1FGnBSiEed55udkn1pk) | 9935798921606 | 9935798921606 | 一致 |
| 12 | [F11mt2PsYTR7RF7hzfvFyeFbWREiCS3soa5pGbPX88Lb](https://solscan.io/account/F11mt2PsYTR7RF7hzfvFyeFbWREiCS3soa5pGbPX88Lb) | 9235383505938 | 9235383505938 | 一致 |
| 13 | [4zTQe6QiUWqAD8czsGpXdm8hMHNnh38DF19KS5mXKBa3](https://solscan.io/account/4zTQe6QiUWqAD8czsGpXdm8hMHNnh38DF19KS5mXKBa3) | 8527681781751 | 8527681781751 | 一致 |
| 14 | [Fq6EF3JFARLTTSywz7L2KKw7BUBcrP96c4DLpmLEYLL9](https://solscan.io/account/Fq6EF3JFARLTTSywz7L2KKw7BUBcrP96c4DLpmLEYLL9) | 8011857536235 | 8011857536235 | 一致 |
| 15 | [5hvWbBdyAwiuNUy7Ts6huS1KW2ijiHMZqku2LBM4ncTZ](https://solscan.io/account/5hvWbBdyAwiuNUy7Ts6huS1KW2ijiHMZqku2LBM4ncTZ) | 7776073694653 | 7776073694653 | 一致 |
| 16 | [8GMuQQUWTfP8fuHoeS9W3Eme61io5my2KhexGwQT6xbF](https://solscan.io/account/8GMuQQUWTfP8fuHoeS9W3Eme61io5my2KhexGwQT6xbF) | 6983323498557 | 6983323498557 | 一致 |
| 17 | [3mLzBfzWbtZKaQiwMhPrV23QvrmByCR62QD66FzCUcsw](https://solscan.io/account/3mLzBfzWbtZKaQiwMhPrV23QvrmByCR62QD66FzCUcsw) | 6487611253439 | 6487611253439 | 一致 |
| 18 | [AazZbMJbBkvSUvjDc3bSazUUEpiiNx8Lg92mRcfHEcj3](https://solscan.io/account/AazZbMJbBkvSUvjDc3bSazUUEpiiNx8Lg92mRcfHEcj3) | 6432538422584 | 6432538422584 | 一致 |
| 19 | [Hd6hnZVEcR3fFc1DGcjDpFkoSgJ1oSFgxLF4rCZDyhjJ](https://solscan.io/account/Hd6hnZVEcR3fFc1DGcjDpFkoSgJ1oSFgxLF4rCZDyhjJ) | 5996325121809 | 5996325121809 | 一致 |
| 20 | [BA5P3gNKSaiv2i2618F5FLd9KL8F6jhkXoNixQSAT4xR](https://solscan.io/account/BA5P3gNKSaiv2i2618F5FLd9KL8F6jhkXoNixQSAT4xR) | 5935005046628 | 5935005046628 | 一致 |

| 开盘买入 | slot | 原子单位 | 链上净增 |
| --- | --- | --- | --- |
| [3rsnamo2om28bvC8eEn5URusvjjWcL3Va2LFpGYnRskeeTgqy5f8w8ZaGmQVf5r4Jm6G5qNjM6EnYnhRg5pm6pP4](https://solscan.io/tx/3rsnamo2om28bvC8eEn5URusvjjWcL3Va2LFpGYnRskeeTgqy5f8w8ZaGmQVf5r4Jm6G5qNjM6EnYnhRg5pm6pP4) | 435366376 | 96449438144093 | 96449438144093 |

卖出抽样 [48AkxiEoSQVW3oYdrFivrnXGLkyjsWox9LPXsWVjMAnJvtBxtkKy8qeNbYmeb1jbxs68jNsPPk4fhFjCAshWDmKL](https://solscan.io/tx/48AkxiEoSQVW3oYdrFivrnXGLkyjsWox9LPXsWVjMAnJvtBxtkKy8qeNbYmeb1jbxs68jNsPPk4fhFjCAshWDmKL)

| 以前发行的 mint | 链上账户 | Pump USD | Jupiter USD |
| --- | --- | --- | --- |
| [HKATU4Bmk56jznGtbfyb6Aats9TmxazEMWAddx5nBAGS](https://solscan.io/account/HKATU4Bmk56jznGtbfyb6Aats9TmxazEMWAddx5nBAGS) | 已初始化 | null | null |
| [HvrmzvXUCDrp96dHjnsrCwvLW6Cy9TvbZAfNQMBbBAGS](https://solscan.io/account/HvrmzvXUCDrp96dHjnsrCwvLW6Cy9TvbZAfNQMBbBAGS) | 已初始化 | null | null |
| [Gnau7FsKA5RxCHMqGzEEEtu3pSqqTjSpBNH52qKFBAGS](https://solscan.io/account/Gnau7FsKA5RxCHMqGzEEEtu3pSqqTjSpBNH52qKFBAGS) | 已初始化 | null | null |
| [GgUAXAfzzU5Pm9czNxUKJJowHcJRTViHdvE9hnrTBAGS](https://solscan.io/account/GgUAXAfzzU5Pm9czNxUKJJowHcJRTViHdvE9hnrTBAGS) | 已初始化 | null | null |
| [HW6DvvRqq2MnqD5YPvXiD7UP21eJFJr3onX64B3XBAGS](https://solscan.io/account/HW6DvvRqq2MnqD5YPvXiD7UP21eJFJr3onX64B3XBAGS) | 已初始化 | null | null |
| [N1kLtCjBVbgqvRVb1WyWuRGhdnYBBADb24nZ1jfBAGS](https://solscan.io/account/N1kLtCjBVbgqvRVb1WyWuRGhdnYBBADb24nZ1jfBAGS) | 已初始化 | null | null |
| [Hmg2FZRP3fp87SVQCshmrf9QGXn3b7ta8E8qcD11BAGS](https://solscan.io/account/Hmg2FZRP3fp87SVQCshmrf9QGXn3b7ta8E8qcD11BAGS) | 已初始化 | null | null |
| [hFit2MwQQsTixGpRfoHPAX1cnuhuCvu7jKSS1ZDBAGS](https://solscan.io/account/hFit2MwQQsTixGpRfoHPAX1cnuhuCvu7jKSS1ZDBAGS) | 已初始化 | null | null |
| [HkBDabXuN7NsYr1pAxicDM66CzWATjwYYMKPngMNBAGS](https://solscan.io/account/HkBDabXuN7NsYr1pAxicDM66CzWATjwYYMKPngMNBAGS) | 已初始化 | null | null |
| [GC2VzwFk5yH1GjBa1qzNXun8XUTALm6ENZx82N7aBAGS](https://solscan.io/account/GC2VzwFk5yH1GjBa1qzNXun8XUTALm6ENZx82N7aBAGS) | 已初始化 | null | null |
| [GGjt4fTTyfgvzAmpTEkrSsh25hETzqsFBr7RioQjBAGS](https://solscan.io/account/GGjt4fTTyfgvzAmpTEkrSsh25hETzqsFBr7RioQjBAGS) | 已初始化 | null | null |
| [Hn1Ek5vEYtddAyVkqZf3zfKhBG9oSkCkgMigZzhpBAGS](https://solscan.io/account/Hn1Ek5vEYtddAyVkqZf3zfKhBG9oSkCkgMigZzhpBAGS) | 已初始化 | null | null |
| [qE4yfefQbTrxuFmCisnw4TdexXairJbUdithDAcBAGS](https://solscan.io/account/qE4yfefQbTrxuFmCisnw4TdexXairJbUdithDAcBAGS) | 已初始化 | null | null |
| [HhzCSpZ9v27FdJ7jAysUvkrs4C1hEkx53Xnbrek2BAGS](https://solscan.io/account/HhzCSpZ9v27FdJ7jAysUvkrs4C1hEkx53Xnbrek2BAGS) | 已初始化 | null | null |
| [mUFGMwB3cf29Y3NZrFdKWBfsVb6m3FpBe8Lh9TrBAGS](https://solscan.io/account/mUFGMwB3cf29Y3NZrFdKWBfsVb6m3FpBe8Lh9TrBAGS) | 已初始化 | null | null |
| [YjfYHXQqhAzdyPpQ7CKYXA7Lx4nDacmkEDVsLyDBAGS](https://solscan.io/account/YjfYHXQqhAzdyPpQ7CKYXA7Lx4nDacmkEDVsLyDBAGS) | 已初始化 | null | null |
| [HUZ3t2dBzP7Y3KRVFoWJeMB1y1wYNWMKiwoNXMV4BAGS](https://solscan.io/account/HUZ3t2dBzP7Y3KRVFoWJeMB1y1wYNWMKiwoNXMV4BAGS) | 已初始化 | null | null |
| [HbDFt9SEsQMtY7VUUE4sFL6C8SzuyLVtqweXnxT9BAGS](https://solscan.io/account/HbDFt9SEsQMtY7VUUE4sFL6C8SzuyLVtqweXnxT9BAGS) | 已初始化 | null | null |
| [H6hPz7hyvLmdDF16qYdMP2k19sa2EzKKVtoogvKPBAGS](https://solscan.io/account/H6hPz7hyvLmdDF16qYdMP2k19sa2EzKKVtoogvKPBAGS) | 已初始化 | null | null |
| [TXu3cByuwfR2fHtwkJeQb56BWKF2Vo261bnjkpbBAGS](https://solscan.io/account/TXu3cByuwfR2fHtwkJeQb56BWKF2Vo261bnjkpbBAGS) | 已初始化 | null | null |
| [Hn7N9GLtC2uMr9Ui6jSwdCurHXPjgeRuVaUwbQV6BAGS](https://solscan.io/account/Hn7N9GLtC2uMr9Ui6jSwdCurHXPjgeRuVaUwbQV6BAGS) | 已初始化 | null | null |
| [Gct5p5zVY4rqtLiMHucsKp8qYZV3LmNKb2vmrEqdBAGS](https://solscan.io/account/Gct5p5zVY4rqtLiMHucsKp8qYZV3LmNKb2vmrEqdBAGS) | 已初始化 | null | null |
| [HSM58WDV11VJ33WNqkbKFY5f8FK7Xaw2fvcvWBYnBAGS](https://solscan.io/account/HSM58WDV11VJ33WNqkbKFY5f8FK7Xaw2fvcvWBYnBAGS) | 已初始化 | null | null |

## ANSEM · [9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump](https://solscan.io/token/9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump)

原始账户复读 slot 487502665。发行快照 slot 487502531，储备快照 slot 487502552。

| 字段 | inspect | 参照 | 结论 |
| --- | --- | --- | --- |
| 创建交易 | [4LteGjWEqA5RZ3EAgQMsw2pgNNnWs7ceKFebkkDSaah6uyYT91Vp8NQLNaRe2rytnSaDHCjoaMeiBnN1SgWQYc2u](https://solscan.io/tx/4LteGjWEqA5RZ3EAgQMsw2pgNNnWs7ceKFebkkDSaah6uyYT91Vp8NQLNaRe2rytnSaDHCjoaMeiBnN1SgWQYc2u) | 426930467 | 已读链 |
| 创建时间 | 2026-06-16T21:05:48.000Z | 2026-06-16T21:05:48.000Z | 一致 |
| 创建者 | [yHCxHBEaJW5tbndqC8JciSThr7U1cqLpdcsvHcx6PRe](https://solscan.io/account/yHCxHBEaJW5tbndqC8JciSThr7U1cqLpdcsvHcx6PRe) | 创建交易包含该地址 | 已解创建指令 |
| 发行平台 | pump.fun | pump.fun | 一致 |
| 供应原子单位（同 slot） | 997349686796092 | 997349686796092 | 一致 |
| 供应原子单位（独立复读） | 997349686796092 | 997349686796092 | 一致 |
| 小数位 | 6 | 6 | 一致 |
| Token 程序 | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | 一致 |
| mintAuthority | null | null | 一致 |
| mintAuthorityEnabled | false | false | 一致 |
| freezeAuthority | null | null | 一致 |
| freezeAuthorityEnabled | false | false | 一致 |
| 扩展 | ["metadataPointer","tokenMetadata"] | ["metadataPointer","tokenMetadata"] | 一致 |
| 元数据可改 | false | false | 一致 |
| 前 20 持仓 | 20 | 20 个 ATA 数量相同 | 见明细 |
| 持仓筛选 | 100 名候选 | 2 个已识别地址排除 | 金库检查 slot 487502533 |
| 前 10 占比 % | 58.43977937 | 58.43977937 | 独立 ATA 合计除以查询时供应 |
| 持有人数 | 151567 | 151568 | Jupiter 两个索引，未全链枚举 |
| 创建者持有原子单位 | 0 | 0 | 一致 |
| 创建者卖出枚数 | 143062465.261543 | 10 笔，首笔链上余额差 -174544.556078 | 索引样本，非全量 |
| 池子 | FnzKY6x7entQ1eR3D225dQyT7ybfka4PskBMQhb8L3CC | FnzKY6x7entQ1eR3D225dQyT7ybfka4PskBMQhb8L3CC | 一致 |
| 池型 | PumpSwap | PumpSwap | 一致 |
| 有效代币储备原子单位 | 20933698110892 | 20933698110892 | 一致 |
| 有效 SOL 储备 lamports | 5508682465496 | 5508682465496 | 一致 |
| LP mint | CevNeicTXqL1oAjqZ3FNmexftzKD4ozqev5DgX2sAgFq | CevNeicTXqL1oAjqZ3FNmexftzKD4ozqev5DgX2sAgFq | 一致 |
| LP 全部销毁 | false | false | 一致 |
| LP 销毁比例 % | 99.39271457 | 99.39271457 | 一致 |
| 买入 1 SOL 价格影响 % | 0.01814987 | 0.01814987 | 一致 |
| 买入 10 SOL 价格影响 % | 0.18120267 | 0.18120267 | 一致 |
| 买入 100 SOL 价格影响 % | 1.78294993 | 1.78294993 | 一致 |
| 开盘买方数 | 2 | 2 | 读到 5 笔，窗口 426930467 |
| 开盘买入占现供应 % | 82.53645719 | 82.53645719 | 3/3 笔余额增量相符 |
| 同源资金 | null | null | Jupiter 路径，无法据此认定同一人 |
| 历史币数 | 4 | 4 | 见下方历史币 mint 和市值 |

持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。

| 排名 | 公开持有人 | 索引 | 链上 ATA | 核对 |
| --- | --- | --- | --- | --- |
| 1 | [7oU9nR9VEvFPwvp2PpXo2LQc6A92QRhcUTwhLWT7MsDM](https://solscan.io/account/7oU9nR9VEvFPwvp2PpXo2LQc6A92QRhcUTwhLWT7MsDM) | 491004200836204 | 491004200836204 | 一致 |
| 2 | [87ZDLDDbMAqmHJwsAgNjpJVCf9gZvwMJJMbFbXNTrkva](https://solscan.io/account/87ZDLDDbMAqmHJwsAgNjpJVCf9gZvwMJJMbFbXNTrkva) | 31124529251058 | 31124529251058 | 一致 |
| 3 | [9SLPTL41SPsYkgdsMzdfJsxymEANKr5bYoBsQzJyKpKS](https://solscan.io/account/9SLPTL41SPsYkgdsMzdfJsxymEANKr5bYoBsQzJyKpKS) | 11308190651457 | 11308190651457 | 一致 |
| 4 | [79F6D51MSKfjdK621TLnVgz35U3srZj1W8b9dxwBHAT1](https://solscan.io/account/79F6D51MSKfjdK621TLnVgz35U3srZj1W8b9dxwBHAT1) | 10874883332275 | 10874883332275 | 一致 |
| 5 | [CLM6E4zpTviEC77nWKogpVLQoXx9tgoQCYJ8NibxKg1Q](https://solscan.io/account/CLM6E4zpTviEC77nWKogpVLQoXx9tgoQCYJ8NibxKg1Q) | 7691007734248 | 7691007734248 | 一致 |
| 6 | [CfmbsuBmZiHqFCDD6Msq3MYYWM4yhsCcbH66zsJUAhiA](https://solscan.io/account/CfmbsuBmZiHqFCDD6Msq3MYYWM4yhsCcbH66zsJUAhiA) | 7081365646348 | 7081365646348 | 一致 |
| 7 | [2g9wfpmnsaU6eQsX6dRCXf9Mhiw9BbimzWoQWFRuB97Q](https://solscan.io/account/2g9wfpmnsaU6eQsX6dRCXf9Mhiw9BbimzWoQWFRuB97Q) | 6805211682024 | 6805211682024 | 一致 |
| 8 | [6Zq16itpPorQsaZiQAUbwoHyifQQeW1oA76h3UfqrVtw](https://solscan.io/account/6Zq16itpPorQsaZiQAUbwoHyifQQeW1oA76h3UfqrVtw) | 6511821837083 | 6511821837083 | 一致 |
| 9 | [77v5PKZU6s5kMg8TXq2nknmTC7i8tnhbHnqLtS3nDRzE](https://solscan.io/account/77v5PKZU6s5kMg8TXq2nknmTC7i8tnhbHnqLtS3nDRzE) | 5234718344394 | 5234718344394 | 一致 |
| 10 | [5k7oe6TaouyXPKuVvi9jx1whfrNMzYcy5MwL2H6PfBx8](https://solscan.io/account/5k7oe6TaouyXPKuVvi9jx1whfrNMzYcy5MwL2H6PfBx8) | 5213027165740 | 5213027165740 | 一致 |
| 11 | [FPFzoyxg5co9FsqxYB6ZQHYKa4Q32XMsk8xTXTffhMiU](https://solscan.io/account/FPFzoyxg5co9FsqxYB6ZQHYKa4Q32XMsk8xTXTffhMiU) | 4641440553524 | 4641440553524 | 一致 |
| 12 | [3pnC88pLPzhq9r1vBYy2rp4YommECpBV5p4wEthu6AjE](https://solscan.io/account/3pnC88pLPzhq9r1vBYy2rp4YommECpBV5p4wEthu6AjE) | 4607529050555 | 4607529050555 | 一致 |
| 13 | [E2jUGJCTuHTgJxePiG5pPuaEkUuFwY4pwgxVA8Q7NHNd](https://solscan.io/account/E2jUGJCTuHTgJxePiG5pPuaEkUuFwY4pwgxVA8Q7NHNd) | 3813267603626 | 3813267603626 | 一致 |
| 14 | [6gGa116HFB1n1iQoL9sbdBarjPHewpkQrUAWF2zKgrT7](https://solscan.io/account/6gGa116HFB1n1iQoL9sbdBarjPHewpkQrUAWF2zKgrT7) | 3649545462027 | 3649545462027 | 一致 |
| 15 | [2P58MpHwn2ZpFe2bHGXfVQywt3nQkEi3smWtpqHwPtdC](https://solscan.io/account/2P58MpHwn2ZpFe2bHGXfVQywt3nQkEi3smWtpqHwPtdC) | 3500000000217 | 3500000000217 | 一致 |
| 16 | [9wxd2wmakGf5dnqT8dNG2tDzvdpWiqcxBhWSXk4PLBDp](https://solscan.io/account/9wxd2wmakGf5dnqT8dNG2tDzvdpWiqcxBhWSXk4PLBDp) | 3449741112418 | 3449741112418 | 一致 |
| 17 | [HNwmr8L4saZfiXbqkvCccVYqCsadhFVVHs8jCn4sYTud](https://solscan.io/account/HNwmr8L4saZfiXbqkvCccVYqCsadhFVVHs8jCn4sYTud) | 3178686298606 | 3178686298606 | 一致 |
| 18 | [EeiWEJNqoGosFA7oWPEZJbm9ntf6umdTV7cWHxYDeDHb](https://solscan.io/account/EeiWEJNqoGosFA7oWPEZJbm9ntf6umdTV7cWHxYDeDHb) | 3173989512556 | 3173989512556 | 一致 |
| 19 | [34ZkXyd5D9VLPA3La3ineCsKbavCVGCz9kJP2MivZ2QT](https://solscan.io/account/34ZkXyd5D9VLPA3La3ineCsKbavCVGCz9kJP2MivZ2QT) | 3089867836600 | 3089867836600 | 一致 |
| 20 | [6zxUfx8HqmU47yLVfsan3A74hrfDnrNFUtnwSyfaCyto](https://solscan.io/account/6zxUfx8HqmU47yLVfsan3A74hrfDnrNFUtnwSyfaCyto) | 2883611701708 | 2883611701708 | 一致 |

| 开盘买入 | slot | 原子单位 | 链上净增 |
| --- | --- | --- | --- |
| [4LteGjWEqA5RZ3EAgQMsw2pgNNnWs7ceKFebkkDSaah6uyYT91Vp8NQLNaRe2rytnSaDHCjoaMeiBnN1SgWQYc2u](https://solscan.io/tx/4LteGjWEqA5RZ3EAgQMsw2pgNNnWs7ceKFebkkDSaah6uyYT91Vp8NQLNaRe2rytnSaDHCjoaMeiBnN1SgWQYc2u) | 426930467 | 792454486758954 | 792454486758954 |
| [UGfH7ngiC1bq14Lwdw9Jp5PVCeDBksBJcenAPpoQCSZJhhmmxNF7YRFBjjL9NNzW4GbabZi7GG4RbFzga4bybjz](https://solscan.io/tx/UGfH7ngiC1bq14Lwdw9Jp5PVCeDBksBJcenAPpoQCSZJhhmmxNF7YRFBjjL9NNzW4GbabZi7GG4RbFzga4bybjz) | 426930467 | 645513241046 | 645513241046 |
| [Q8uA1zn27PzG7zhe53VPm5qkE7duD4MLdPpj5s8Ugf8FMNksqUDN5aAPTuZSV6MRmC4C57UxypxF6zaHzt1QT8K](https://solscan.io/tx/Q8uA1zn27PzG7zhe53VPm5qkE7duD4MLdPpj5s8Ugf8FMNksqUDN5aAPTuZSV6MRmC4C57UxypxF6zaHzt1QT8K) | 426930467 | 30077097302155 | 30077097302155 |

卖出抽样 [2TpHy4m3EjV5BrYi3vpwbB9oh5SgpKwpzYtE3GtTMRvtREJknpxUbdsM3UXtBxyidtx9jrbTgc5njz48SqVA6qgQ](https://solscan.io/tx/2TpHy4m3EjV5BrYi3vpwbB9oh5SgpKwpzYtE3GtTMRvtREJknpxUbdsM3UXtBxyidtx9jrbTgc5njz48SqVA6qgQ)

| 以前发行的 mint | 链上账户 | Pump USD | Jupiter USD |
| --- | --- | --- | --- |
| [8nSiZtfgggpbpobZns5d62pWnek2yAv23pom7A6ZBAGS](https://solscan.io/account/8nSiZtfgggpbpobZns5d62pWnek2yAv23pom7A6ZBAGS) | 已初始化 | null | null |
| [EjHxVoc4q4ty77fzAR9JEou2t9n23hc8dFCC6GXqBAGS](https://solscan.io/account/EjHxVoc4q4ty77fzAR9JEou2t9n23hc8dFCC6GXqBAGS) | 已初始化 | null | null |
| [6t3KyPKBsNNcrh1KkkJsBd4Ky38gZw5km2Vh4q9GBAGS](https://solscan.io/account/6t3KyPKBsNNcrh1KkkJsBd4Ky38gZw5km2Vh4q9GBAGS) | 已初始化 | null | null |
| [9rkK7xcT1PNzMaNs3mfZiASbwrimySHJWERgYA4DBAGS](https://solscan.io/account/9rkK7xcT1PNzMaNs3mfZiASbwrimySHJWERgYA4DBAGS) | 已初始化 | 57951.06457679252 | null |

## Buttcoin · [Cm6fNnMk7NfzStP9CZpsQA2v3jjzbcYGAxdJySmHpump](https://solscan.io/token/Cm6fNnMk7NfzStP9CZpsQA2v3jjzbcYGAxdJySmHpump)

原始账户复读 slot 487502729。发行快照 slot 487502535，储备快照 slot 487502554。

| 字段 | inspect | 参照 | 结论 |
| --- | --- | --- | --- |
| 创建交易 | [xf92E7NDWX3qjfRnbw762atsM6Cq4pd5QJvvZKVKGQKLHUzKDM2rdqoL8jwhyQELzKGnJp4P3WRBfojEVU92Yp1](https://solscan.io/tx/xf92E7NDWX3qjfRnbw762atsM6Cq4pd5QJvvZKVKGQKLHUzKDM2rdqoL8jwhyQELzKGnJp4P3WRBfojEVU92Yp1) | 392354488 | 已读链 |
| 创建时间 | 2026-01-09T13:16:01.000Z | 2026-01-09T13:16:01.000Z | 一致 |
| 创建者 | [FHcbifouatL7WFxwD8JjkRtfZhhuEUFpdtwkdXwFCYS5](https://solscan.io/account/FHcbifouatL7WFxwD8JjkRtfZhhuEUFpdtwkdXwFCYS5) | 创建交易包含该地址 | 已解创建指令 |
| 发行平台 | pump.fun | pump.fun | 一致 |
| 供应原子单位（同 slot） | 999731308864326 | 999731308864326 | 一致 |
| 供应原子单位（独立复读） | 999731308864326 | 999731308864326 | 一致 |
| 小数位 | 6 | 6 | 一致 |
| Token 程序 | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | 一致 |
| mintAuthority | null | null | 一致 |
| mintAuthorityEnabled | false | false | 一致 |
| freezeAuthority | null | null | 一致 |
| freezeAuthorityEnabled | false | false | 一致 |
| 扩展 | ["metadataPointer","tokenMetadata"] | ["metadataPointer","tokenMetadata"] | 一致 |
| 元数据可改 | false | false | 一致 |
| 前 20 持仓 | 20 | 20 个 ATA 数量相同 | 见明细 |
| 持仓筛选 | 100 名候选 | 13 个已识别地址排除 | 金库检查 slot 487502538 |
| 前 10 占比 % | 14.43931178 | 14.43931178 | 独立 ATA 合计除以查询时供应 |
| 持有人数 | 22605 | 22605 | Jupiter 两个索引，未全链枚举 |
| 创建者持有原子单位 | 0 | 0 | 一致 |
| 创建者卖出枚数 | null | 0 笔，首笔链上余额差 null | 索引样本，非全量 |
| 池子 | FFcYgSSgWHforA9rXXkA48p8YFoz8TSW85Jpo3CQHDyS | FFcYgSSgWHforA9rXXkA48p8YFoz8TSW85Jpo3CQHDyS | 一致 |
| 池型 | PumpSwap | PumpSwap | 一致 |
| 有效代币储备原子单位 | 40511642653758 | 40511642653758 | 一致 |
| 有效 SOL 储备 lamports | 3982679157817 | 3982679157817 | 一致 |
| LP mint | 6kwB3aPCKW696mXh9LMM6uFPRGNuYTCf2CSyJr2uksef | 6kwB3aPCKW696mXh9LMM6uFPRGNuYTCf2CSyJr2uksef | 一致 |
| LP 全部销毁 | false | false | 一致 |
| LP 销毁比例 % | 99.99988509 | 99.99988509 | 一致 |
| 买入 1 SOL 价格影响 % | 0.02510242 | 0.02510242 | 一致 |
| 买入 10 SOL 价格影响 % | 0.25045839 | 0.25045839 | 一致 |
| 买入 100 SOL 价格影响 % | 2.449372 | 2.449372 | 一致 |
| 开盘买方数 | 1 | 1 | 读到 1 笔，窗口 392354488 |
| 开盘买入占现供应 % | 2.7542284 | 2.7542284 | 1/1 笔余额增量相符 |
| 同源资金 | null | null | Jupiter 路径，无法据此认定同一人 |
| 历史币数 | 0 | 0 | 见下方历史币 mint 和市值 |

持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。

| 排名 | 公开持有人 | 索引 | 链上 ATA | 核对 |
| --- | --- | --- | --- | --- |
| 1 | [XzRRpLhVJStg5u1yBCcgSafwFdZnrteH7GXYzXxZCFE](https://solscan.io/account/XzRRpLhVJStg5u1yBCcgSafwFdZnrteH7GXYzXxZCFE) | 22096716516949 | 22096716516949 | 一致 |
| 2 | [6ma8vMM99YNj7MPAht87913XoG5qricmvaWJCnRxNPxW](https://solscan.io/account/6ma8vMM99YNj7MPAht87913XoG5qricmvaWJCnRxNPxW) | 20620089817261 | 20620089817261 | 一致 |
| 3 | [4z1CxYoMKnmrXESKSBx35vtfXuQivWqqZxmimwF9k7B6](https://solscan.io/account/4z1CxYoMKnmrXESKSBx35vtfXuQivWqqZxmimwF9k7B6) | 15015184235606 | 15015184235606 | 一致 |
| 4 | [FA4PMyR7tHHPyX3kDLotEQjDkp5RBv1hXXQWCT4T8q8Q](https://solscan.io/account/FA4PMyR7tHHPyX3kDLotEQjDkp5RBv1hXXQWCT4T8q8Q) | 14386352888079 | 14386352888079 | 一致 |
| 5 | [A3LNDYDzfL48bvnejRXprMB7bDEZScyphk9PBqpG5KHb](https://solscan.io/account/A3LNDYDzfL48bvnejRXprMB7bDEZScyphk9PBqpG5KHb) | 13938178506548 | 13938178506548 | 一致 |
| 6 | [DoyNPhjraPTQc2stg58qA3n7hRCHLCchSXZir7okvdGJ](https://solscan.io/account/DoyNPhjraPTQc2stg58qA3n7hRCHLCchSXZir7okvdGJ) | 13670591938716 | 13670591938716 | 一致 |
| 7 | [Eb3ZDeXg1nYteYWUNqqdCvpsd8ZNrUpiqyM38n7xD4Cp](https://solscan.io/account/Eb3ZDeXg1nYteYWUNqqdCvpsd8ZNrUpiqyM38n7xD4Cp) | 11729203148384 | 11729203148384 | 一致 |
| 8 | [812re1CVEYcPvUAfyYLawTTiD4fUk8y64k6rGu7A6WoX](https://solscan.io/account/812re1CVEYcPvUAfyYLawTTiD4fUk8y64k6rGu7A6WoX) | 11677067127018 | 11677067127018 | 一致 |
| 9 | [HUngge7SdtFbdJBMYijxEmbjaNWUY3R68hE1g8AtgtmJ](https://solscan.io/account/HUngge7SdtFbdJBMYijxEmbjaNWUY3R68hE1g8AtgtmJ) | 10916030441843 | 10916030441843 | 一致 |
| 10 | [5gWYu9rVYVvCDZf1cPRf3uDvTisaqRB7R84djCvysV79](https://solscan.io/account/5gWYu9rVYVvCDZf1cPRf3uDvTisaqRB7R84djCvysV79) | 10304906000000 | 10304906000000 | 一致 |
| 11 | [47H4rLfEBxEtx24FrfyKUcscpcn8uRGRkT7sGLULW6J1](https://solscan.io/account/47H4rLfEBxEtx24FrfyKUcscpcn8uRGRkT7sGLULW6J1) | 10000000000000 | 10000000000000 | 一致 |
| 12 | [B6V7KPBrSmtVmYhS44zS8ASrz6hNjeZCvptWzojVB5Yo](https://solscan.io/account/B6V7KPBrSmtVmYhS44zS8ASrz6hNjeZCvptWzojVB5Yo) | 10000000000000 | 10000000000000 | 一致 |
| 13 | [AqanKvFFMy5kJ7hdNw4r3CTFR62xBei4YxDnw1AqokRr](https://solscan.io/account/AqanKvFFMy5kJ7hdNw4r3CTFR62xBei4YxDnw1AqokRr) | 9079388605221 | 9079388605221 | 一致 |
| 14 | [63oWFrUrKAttwodRuQe6uCrtKDSkbzQGfCwDP4JXgdB6](https://solscan.io/account/63oWFrUrKAttwodRuQe6uCrtKDSkbzQGfCwDP4JXgdB6) | 9012249782549 | 9012249782549 | 一致 |
| 15 | [6GmcMs4mYB5MhfWpPcc7hSVdWDgQKf3ST1K4MrEk36my](https://solscan.io/account/6GmcMs4mYB5MhfWpPcc7hSVdWDgQKf3ST1K4MrEk36my) | 8095997699858 | 8095997699858 | 一致 |
| 16 | [Cw3DC7NMLp6whVkH8dSuEpMTgvrh53Rcs9VMTs9vGQK3](https://solscan.io/account/Cw3DC7NMLp6whVkH8dSuEpMTgvrh53Rcs9VMTs9vGQK3) | 7680023855898 | 7680023855898 | 一致 |
| 17 | [2uYad2a2gYWR3HnPWfMpcQgcA9vgyi7Xw3KFaGJm3eYK](https://solscan.io/account/2uYad2a2gYWR3HnPWfMpcQgcA9vgyi7Xw3KFaGJm3eYK) | 7303690354895 | 7303690354895 | 一致 |
| 18 | [2sp8wgRrqA5BoNL66q2wvYCatZBwJMixZH3iKumXTNsj](https://solscan.io/account/2sp8wgRrqA5BoNL66q2wvYCatZBwJMixZH3iKumXTNsj) | 7158019481300 | 7158019481300 | 一致 |
| 19 | [5WQqNReXvhqMSkApeJhYiPyGEPUSn6LmKGvM3JiqoUF3](https://solscan.io/account/5WQqNReXvhqMSkApeJhYiPyGEPUSn6LmKGvM3JiqoUF3) | 7026790864929 | 7026790864929 | 一致 |
| 20 | [5MGvPrQy6ui4vFFdHp81JyVetXdhk5Sh2EvkYGe2Fgi3](https://solscan.io/account/5MGvPrQy6ui4vFFdHp81JyVetXdhk5Sh2EvkYGe2Fgi3) | 6025932385820 | 6025932385820 | 一致 |

| 开盘买入 | slot | 原子单位 | 链上净增 |
| --- | --- | --- | --- |
| [xf92E7NDWX3qjfRnbw762atsM6Cq4pd5QJvvZKVKGQKLHUzKDM2rdqoL8jwhyQELzKGnJp4P3WRBfojEVU92Yp1](https://solscan.io/tx/xf92E7NDWX3qjfRnbw762atsM6Cq4pd5QJvvZKVKGQKLHUzKDM2rdqoL8jwhyQELzKGnJp4P3WRBfojEVU92Yp1) | 392354488 | 27534883660147 | 27534883660147 |

## mihao · [4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump](https://solscan.io/token/4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump)

原始账户复读 slot 487502675。发行快照 slot 487502539，储备快照 slot 487502556。

| 字段 | inspect | 参照 | 结论 |
| --- | --- | --- | --- |
| 创建交易 | [3TeNATBbcgiXbNFRf4RF7pC5AZopsUVPwafQYTo2t6kfXhVLzr1Fv21Mz1uhGXpd6rYKjhcXpJvAfwfBKmA7TrPX](https://solscan.io/tx/3TeNATBbcgiXbNFRf4RF7pC5AZopsUVPwafQYTo2t6kfXhVLzr1Fv21Mz1uhGXpd6rYKjhcXpJvAfwfBKmA7TrPX) | 461274116 | 已读链 |
| 创建时间 | 2026-10-25T13:27:41.000Z | 2026-10-25T13:27:41.000Z | 一致 |
| 创建者 | [9tH2zRYdS3X7PEcsPno3GST1EHe8GX8CSNih1pKpamAp](https://solscan.io/account/9tH2zRYdS3X7PEcsPno3GST1EHe8GX8CSNih1pKpamAp) | 创建交易包含该地址 | 已解创建指令 |
| 发行平台 | pump.fun | pump.fun | 一致 |
| 供应原子单位（同 slot） | 940784980493415 | 940784980493415 | 一致 |
| 供应原子单位（独立复读） | 940784980493415 | 940784980493415 | 一致 |
| 小数位 | 6 | 6 | 一致 |
| Token 程序 | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | 一致 |
| mintAuthority | null | null | 一致 |
| mintAuthorityEnabled | false | false | 一致 |
| freezeAuthority | null | null | 一致 |
| freezeAuthorityEnabled | false | false | 一致 |
| 扩展 | ["metadataPointer","tokenMetadata"] | ["metadataPointer","tokenMetadata"] | 一致 |
| 元数据可改 | false | false | 一致 |
| 前 20 持仓 | 20 | 20 个 ATA 数量相同 | 见明细 |
| 持仓筛选 | 100 名候选 | 6 个已识别地址排除 | 金库检查 slot 487502541 |
| 前 10 占比 % | 19.14108385 | 19.14108385 | 独立 ATA 合计除以查询时供应 |
| 持有人数 | 47150 | 47150 | Jupiter 两个索引，未全链枚举 |
| 创建者持有原子单位 | 32724272528580 | 32724272528580 | 一致 |
| 创建者卖出枚数 | null | 0 笔，首笔链上余额差 null | 索引样本，非全量 |
| 池子 | Ho1aSG6WGH1FfXdEHrK2f4Ggt1Hoxo9s5jcLMDqeyeBz | Ho1aSG6WGH1FfXdEHrK2f4Ggt1Hoxo9s5jcLMDqeyeBz | 一致 |
| 池型 | PumpSwap | PumpSwap | 一致 |
| 有效代币储备原子单位 | 34697234416437 | 34697234416437 | 一致 |
| 有效 SOL 储备 lamports | 1915525918552 | 1915525918552 | 一致 |
| LP mint | B1zjCcbNFkLqcYXkmaxpaJKvRDqNzSohUcigPZA7Pcua | B1zjCcbNFkLqcYXkmaxpaJKvRDqNzSohUcigPZA7Pcua | 一致 |
| LP 全部销毁 | true | true | 一致 |
| LP 销毁比例 % | 100 | 100 | 一致 |
| 买入 1 SOL 价格影响 % | 0.05217774 | 0.05217774 | 一致 |
| 买入 10 SOL 价格影响 % | 0.51933863 | 0.51933863 | 一致 |
| 买入 100 SOL 价格影响 % | 4.9614842 | 4.9614842 | 一致 |
| 开盘买方数 | 1 | 1 | 读到 3 笔，窗口 461274116 |
| 开盘买入占现供应 % | 16.34522715 | 16.34522715 | 1/1 笔余额增量相符 |
| 同源资金 | 0 | 1 | Jupiter 路径，无法据此认定同一人 |
| 历史币数 | 3 | 3 | 见下方历史币 mint 和市值 |

持仓按原子单位对照。索引按持有人聚合，独立读数只含 ATA，期间转账也可能造成差异。

| 排名 | 公开持有人 | 索引 | 链上 ATA | 核对 |
| --- | --- | --- | --- | --- |
| 1 | [9tH2zRYdS3X7PEcsPno3GST1EHe8GX8CSNih1pKpamAp](https://solscan.io/account/9tH2zRYdS3X7PEcsPno3GST1EHe8GX8CSNih1pKpamAp) | 32724272528580 | 32724272528580 | 一致 |
| 2 | [2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht](https://solscan.io/account/2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht) | 30047444234657 | 30047444234657 | 一致 |
| 3 | [DC4hMctYniy4bz1ocMuqvR7RJC8qtfu9ZAHDjxPtMLEo](https://solscan.io/account/DC4hMctYniy4bz1ocMuqvR7RJC8qtfu9ZAHDjxPtMLEo) | 20001610387016 | 20001610387016 | 一致 |
| 4 | [AvGiSdrkwtGYhrrFXZPtdhNhV4pASUR67TmRjfaKGdMP](https://solscan.io/account/AvGiSdrkwtGYhrrFXZPtdhNhV4pASUR67TmRjfaKGdMP) | 19606786820345 | 19606786820345 | 一致 |
| 5 | [Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6](https://solscan.io/account/Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6) | 16403766367188 | 16403766367188 | 一致 |
| 6 | [9gPVCsv4h812P4Mzw1AdczJLPtYVgVkLfaQ9waA3W36L](https://solscan.io/account/9gPVCsv4h812P4Mzw1AdczJLPtYVgVkLfaQ9waA3W36L) | 15000000000000 | 15000000000000 | 一致 |
| 7 | [87rRdssFiTJKY4MGARa4G5vQ31hmR7MxSmhzeaJ5AAxJ](https://solscan.io/account/87rRdssFiTJKY4MGARa4G5vQ31hmR7MxSmhzeaJ5AAxJ) | 12917306009410 | 12917306009410 | 一致 |
| 8 | [2SeHoXXuWsSj4GanNS5TJfpmKNUtTB9pmtkYQdbyqRQ9](https://solscan.io/account/2SeHoXXuWsSj4GanNS5TJfpmKNUtTB9pmtkYQdbyqRQ9) | 11441351696890 | 11441351696890 | 一致 |
| 9 | [7entn7t3scbg2fq7fCmNgYebRDiju5DUaw1subwYZxrP](https://solscan.io/account/7entn7t3scbg2fq7fCmNgYebRDiju5DUaw1subwYZxrP) | 11011810157958 | 11011810157958 | 一致 |
| 10 | [2nU2nEYxMWHbgpdf7U4r1NshFCx7dHXDPSR8RVkZDknW](https://solscan.io/account/2nU2nEYxMWHbgpdf7U4r1NshFCx7dHXDPSR8RVkZDknW) | 10922093779352 | 10922093779352 | 一致 |
| 11 | [5k7oe6TaouyXPKuVvi9jx1whfrNMzYcy5MwL2H6PfBx8](https://solscan.io/account/5k7oe6TaouyXPKuVvi9jx1whfrNMzYcy5MwL2H6PfBx8) | 10480193069253 | 10480193069253 | 一致 |
| 12 | [CtCYYfWVuZW18JtpJHq2NGPNr2nRibe2t6J52CN7e14J](https://solscan.io/account/CtCYYfWVuZW18JtpJHq2NGPNr2nRibe2t6J52CN7e14J) | 10003111011259 | 10003111011259 | 一致 |
| 13 | [E5KPzhc3NdWztE6qg1juWfZKTUHLdhD3efFCzBZUXWka](https://solscan.io/account/E5KPzhc3NdWztE6qg1juWfZKTUHLdhD3efFCzBZUXWka) | 9970401381084 | 9970401381084 | 一致 |
| 14 | [2Ffr31ocktVYw8b6bDLUChtBKhhkcjNHoQcMJqBd4AKC](https://solscan.io/account/2Ffr31ocktVYw8b6bDLUChtBKhhkcjNHoQcMJqBd4AKC) | 9543644043846 | 9543644043846 | 一致 |
| 15 | [C481ZKiw4TZGs4EjNkhm6TB7s17swzmqAmCcNm73vGnW](https://solscan.io/account/C481ZKiw4TZGs4EjNkhm6TB7s17swzmqAmCcNm73vGnW) | 9408532085574 | 9408532085574 | 一致 |
| 16 | [EsqEkirkY6s1RPsb3YaJZcP4APQz77BWmBAVCsbNNhpj](https://solscan.io/account/EsqEkirkY6s1RPsb3YaJZcP4APQz77BWmBAVCsbNNhpj) | 8999988794794 | 8999988794794 | 一致 |
| 17 | [G1G2khKFmk96fdkPWkewUHfzENPYg4vtLGtvaxoVG56G](https://solscan.io/account/G1G2khKFmk96fdkPWkewUHfzENPYg4vtLGtvaxoVG56G) | 8396594639741 | 8396594639741 | 一致 |
| 18 | [GhWtUf9FDnVykKs4Z5bBG5XUXnZmQz7QgBSWNRenDU3E](https://solscan.io/account/GhWtUf9FDnVykKs4Z5bBG5XUXnZmQz7QgBSWNRenDU3E) | 8162003826643 | 8162003826643 | 一致 |
| 19 | [7YzAoBQMDFbMxxGZVBt1YZqARcF9oGkpUMVuMLpbGbGc](https://solscan.io/account/7YzAoBQMDFbMxxGZVBt1YZqARcF9oGkpUMVuMLpbGbGc) | 8059190846814 | 8059190846814 | 一致 |
| 20 | [GJCtwrTgC9Xj3dQAh16Jyjv5mnQQfYXNMnc8uy7N8noL](https://solscan.io/account/GJCtwrTgC9Xj3dQAh16Jyjv5mnQQfYXNMnc8uy7N8noL) | 7545377128145 | 7545377128145 | 一致 |

| 开盘买入 | slot | 原子单位 | 链上净增 |
| --- | --- | --- | --- |
| [3TeNATBbcgiXbNFRf4RF7pC5AZopsUVPwafQYTo2t6kfXhVLzr1Fv21Mz1uhGXpd6rYKjhcXpJvAfwfBKmA7TrPX](https://solscan.io/tx/3TeNATBbcgiXbNFRf4RF7pC5AZopsUVPwafQYTo2t6kfXhVLzr1Fv21Mz1uhGXpd6rYKjhcXpJvAfwfBKmA7TrPX) | 461274116 | 153773442053165 | 153773442053165 |

| 以前发行的 mint | 链上账户 | Pump USD | Jupiter USD |
| --- | --- | --- | --- |
| [93GPSsHwehxzeVvGmzvSjQe1Eo4ZuUpAu74LvdRepump](https://solscan.io/account/93GPSsHwehxzeVvGmzvSjQe1Eo4ZuUpAu74LvdRepump) | 已初始化 | 3203.3569584894617 | 3227.814925771186 |
| [Dg2BuDyA6Af4gcCgeu5vN84N6eYDuKJfedAtg5RNpump](https://solscan.io/account/Dg2BuDyA6Af4gcCgeu5vN84N6eYDuKJfedAtg5RNpump) | 已初始化 | 11760.743294336547 | 11771.382776738687 |
| [C493YhUFRt9zFgzLRm3SckCEXeouGse8iUoW3EeFpump](https://solscan.io/account/C493YhUFRt9zFgzLRm3SckCEXeouGse8iUoW3EeFpump) | 已初始化 | 5143.603251849763 | 5078.018468314588 |
