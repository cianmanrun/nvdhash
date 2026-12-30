import { cfg, esc, short } from './ui.js'
import { copy } from './copy.js'
import { feeRows } from './fees.js'
// 发射台的文档。费率和工具包由配置控制：没定的不显示
const addr = (a) => a ? `<a href="https://solscan.io/account/${a}" target="_blank" rel="noopener">${short(a)}</a>` : null
const table = (h, r) => ({ h, r: r.filter((x) => x.at(-1) != null) }), DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
const rates = lang => feeRows(lang).map(([, label, value]) => [esc(label), esc(value)])
const cpuTitle = lang => `<strong>${copy[lang].launch.cls.cpu.t}</strong>`
const gpuScope = lang => {
  const { t, d } = copy[lang].launch.cls.gpu
  return `<strong>${t}</strong><br>${d}`
}
const proofStep = (lang, cpu) => `${cpuTitle(lang)}<br>${cpu}<br><br>${gpuScope(lang)}`
const eg = [['SmolLM2 1.7B', '1,711,376,384', '1,711,376,384'], ['Qwen3 0.6B', '596,049,920', '596,049,920']]
export const docs = {
  en: [
    ['overview', 'Overview', [
      'Selora is a launchpad for AI models with sealed weights. A creator submits a model file to a machine that runs inside trusted hardware. The machine counts the parameters of the model and signs the count. The creator then mints a token whose supply equals that count.',
      'The weights are not published. The public record of a model consists of its parameter count, a commitment to its weights, its token and the answers it returns. Each answer is signed by the machine that produced it.',
    ]],
    ['launch', 'Launch flow', [
      { l: ['The creator selects a model file in GGUF format. The browser reads the file header and displays the parameter count. No data leaves the device at this step.', proofStep('en', 'The browser requests the hardware attestation of a machine and verifies it. Verification covers the processor signature chain, the measurement of the machine software and the public key of the machine.'), 'The browser encrypts the file to the machine and uploads it in authenticated chunks. The creator signs the upload with a wallet.', 'The machine decrypts the file in memory, counts the parameters, computes the commitment and signs a certificate.', 'The creator signs the launch. It creates the token with a supply equal to the parameter count, opens the bonding curve and records the certificate in a memo.', 'The machine loads the model and serves it through a public endpoint.'] },
      cfg.kit ? `A creator without a model file can produce one from open weights with the <a href="${cfg.kit}" target="_blank" rel="noopener">Selora model kit</a>. The kit fine-tunes or merges a base model and prints the parameter count of the result.` : null,
    ].filter(Boolean)],
    ['supply', 'Token supply', [
      'The supply of a model token equals the parameter count of the model. One token corresponds to one parameter. The token has six decimals, a fixed supply, no mint authority and no freeze authority.',
      'The parameter count is the total number of elements across all tensors in the model file. Quantization changes the size of an element and leaves the count unchanged. Tensors that share weights are stored once and counted once.',
      table(['Public model', 'Parameters', 'Token supply'], eg),
      'The counts above are read from the public GGUF files of each model. All models follow the same market-cap curve: the unit price scales with the supply, and a model with more parameters has a lower price per token at the same market cap.',
    ]],
    ['certificate', 'Certificate', [
      'The certificate is a statement signed by the machine. It contains the commitment, the parameter count, the wallet of the creator, the public key of the machine and a timestamp.',
      'The commitment is the root of a Merkle tree built over all tensors of the model, ordered by name. Each leaf covers the name, shape, type and data hash of one tensor. The same file always yields the same commitment, and the commitment reveals no weight.',
      'The launch transaction records the certificate in a memo. Any party can read the memo and compare the parameter count with the token supply.',
      'The certificate does not state the architecture, the quantization or the origin of the model.',
    ]],
    ['machines', 'Machines', [
      cpuTitle('en'),
      'A machine is a container that runs inside an Intel TDX confidential virtual machine. The processor encrypts its memory, and the operator of the host cannot read it.',
      'The processor signs a report that contains a measurement of the machine software and the public key of the machine. The browser verifies this report against the Intel root key before any file is sent. A machine that runs modified software produces a different measurement.',
      'The machine stores model files on an encrypted disk under a key that only the same measured software can derive. Plaintext weights are not written to unencrypted storage and are not logged.',
      'Models share a machine. The machine keeps a limited number of models in memory and loads the others on request.',
      gpuScope('en'),
    ]],
    ['evaluation', 'Evaluation and receipts', [
      'Selora runs no benchmark and publishes no score or ranking. The capability of a model is established by the parties that test it.',
      'Each model answers through an OpenAI-compatible endpoint. Existing evaluation tools can use the endpoint without modification.',
      'Each answer carries a receipt: an Ed25519 signature by the machine over the commitment of the model, the digest of the request, the digest of the answer and a timestamp. A receipt proves that the model with that commitment produced that answer.',
      'Requests are rate-limited. The machine does not log requests or answers.',
    ]],
    ['market', 'Market and fees', [
      'A model token opens on a bonding curve of the Meteora Dynamic Bonding Curve program, quoted in SOL. When the curve reaches its graduation threshold, liquidity migrates to a Meteora DAMM v2 pool and is locked.',
      'Selora deploys no program that holds user funds. The curve, the pool and the fee accounts belong to the Meteora programs.',
      table(['Fee', 'Rate'], rates('en')),
    ].filter(Boolean)],
    ['versions', 'Versions', [
      'A creator can replace the weights of a model with a new file. The new file must have a parameter count equal to the token supply. The machine signs a new certificate, and the creator records the new commitment in a memo transaction.',
      'All previous commitments remain public. A receipt always names the commitment that produced the answer.',
    ]],
    ['visibility', 'What is public', [
      cpuTitle('en'),
      table(['Item', 'Creator', 'Machine operator', 'Public'], [['Weights', 'Yes', 'No', 'No'], ['Architecture and quantization', 'Yes', 'No', 'No'], ['Parameter count', 'Yes', 'Yes', 'Yes'], ['Commitment', 'Yes', 'Yes', 'Yes'], ['Creator wallet', 'Yes', 'Yes', 'Yes'], ['Token holders and trades', 'Yes', 'Yes', 'Yes']]),
      'A creator can disclose the architecture, the training data or the weights at any time. The machine discloses none of them.',
      gpuScope('en'),
    ]],
    ['risks', 'Risks', [
      'A model token carries no claim on the model, its weights, its revenue or the creator. Its price is determined by the market and can fall to zero.',
      'The creator holds a copy of the weights and can publish them, transfer them or stop maintaining the model.',
      'Sealing depends on Intel TDX and on the correctness of the machine software. A flaw in either can expose weights.',
      'A model can be a copy or a minor modification of public weights. The commitment of any public file can be computed with the same rule and compared with the certificate.',
      'Selora verifies the parameter count and the commitment. It does not verify quality, safety, licensing or origin.',
      'A model can be unloaded from the machine. Its token continues to trade while the model is offline.',
      cfg.audit ? null : 'The machine software and the launch flow have not been audited by an independent party.',
    ].filter(Boolean)],
    ['programs', 'Programs', [
      table(['Item', 'Address'], [['Meteora Dynamic Bonding Curve program', addr(DBC)], ['Selora fee wallet', addr(cfg.platform)]]),
    ]],
  ],
  zh: [
    ['overview', '概览', [
      'Selora 是权重封存的 AI 模型的发行平台。创作者把模型文件交给一台运行在可信硬件里的机器，机器数出模型的参数个数并签名，创作者再铸造一个总量等于这个数的代币。',
      '权重不公开。一个模型的公开记录包括参数个数、权重指纹、代币和它返回的回答。每个回答由生成它的机器签名。',
    ]],
    ['launch', '发行流程', [
      { l: ['创作者选择 GGUF 格式的模型文件。浏览器读取文件头并显示参数个数，这一步没有数据离开设备。', proofStep('zh', '浏览器向机器索取硬件证明并核对，核对内容包括处理器签名链、机器软件的度量值和机器公钥。'), '浏览器把文件加密给机器，分块上传，每一块都带认证。创作者用钱包为这次上传签名。', '机器在内存里解密文件，数出参数个数，计算权重指纹，并签出出生证。', '创作者签署发行交易。交易创建总量等于参数个数的代币，开启联合曲线，并把出生证写入备注。', '机器载入模型，通过公开接口提供服务。'] },
      cfg.kit ? `手里没有模型文件的创作者可以用 <a href="${cfg.kit}" target="_blank" rel="noopener">Selora 模型工具包</a>从开源权重制作一个：工具包对底模做微调或合并，并打印结果的参数个数。` : null,
    ].filter(Boolean)],
    ['supply', '代币总量', [
      '模型代币的总量等于模型的参数个数，一枚代币对应一个参数。代币有六位小数，总量固定，没有增发权限和冻结权限。',
      '参数个数是模型文件里全部张量的元素个数之和。量化只改变每个元素的大小，不改变个数。共用权重的张量只存一份，也只数一次。',
      table(['公开模型', '参数个数', '代币总量'], eg),
      '上表的数字读自各模型公开的 GGUF 文件。所有模型走同一条市值曲线：单价随总量缩放，同样的市值下，参数越多的模型每枚代币的价格越低。',
    ]],
    ['certificate', '出生证', [
      '出生证是机器签名的一份声明，内容包括权重指纹、参数个数、创作者的钱包、机器公钥和时间。',
      '权重指纹是对模型全部张量按名称排序后建立的默克尔树的根。每片叶子覆盖一个张量的名称、形状、类型和数据哈希。同一个文件总是得到同一个指纹，指纹不泄露任何权重。',
      '发行交易把出生证写入备注。任何人都可以读取备注，并把参数个数和代币总量对照。',
      '出生证不写模型结构、量化方式和模型来源。',
    ]],
    ['machines', '机器', [
      cpuTitle('zh'),
      '机器是运行在 Intel TDX 保密虚拟机里的一个容器。处理器对它的内存加密，宿主机的运营方无法读取。',
      '处理器签署一份报告，内容包括机器软件的度量值和机器公钥。浏览器在发送任何文件之前，先用 Intel 的根公钥核对这份报告。运行被改动过的软件的机器会得到不同的度量值。',
      '机器把模型文件存在加密磁盘上，钥匙只有同一份经过度量的软件才能派生。明文权重不写入未加密的存储，也不写入日志。',
      '模型合用机器。机器在内存里同时保留有限个模型，其余的在收到请求时载入。',
      gpuScope('zh'),
    ]],
    ['evaluation', '评测和回执', [
      'Selora 不运行基准测试，也不发布分数和排名。模型的能力由测试它的各方确定。',
      '每个模型通过 OpenAI 兼容接口回答，现有的评测工具不用修改就能使用。',
      '每个回答带一份回执：机器对模型的权重指纹、请求摘要、回答摘要和时间所做的 Ed25519 签名。回执证明这个回答由对应这个指纹的模型生成。',
      '请求有频率限制。机器不记录请求和回答。',
    ]],
    ['market', '市场和费用', [
      '模型代币在 Meteora Dynamic Bonding Curve 程序的联合曲线上开盘，以 SOL 计价。曲线到达毕业门槛后，流动性迁入 Meteora DAMM v2 池并锁定。',
      'Selora 不部署任何持有用户资金的程序。曲线、池子和手续费账户都属于 Meteora 的程序。',
      table(['费用', '费率'], rates('zh')),
    ].filter(Boolean)],
    ['versions', '版本', [
      '创作者可以用新文件替换模型的权重。新文件的参数个数必须等于代币总量。机器签出新的出生证，创作者用一笔备注交易登记新的指纹。',
      '以前的指纹全部保持公开。回执总是写明生成回答的那个指纹。',
    ]],
    ['visibility', '哪些信息公开', [
      cpuTitle('zh'),
      table(['项目', '创作者', '机器运营方', '公开'], [['权重', '是', '否', '否'], ['结构和量化方式', '是', '否', '否'], ['参数个数', '是', '是', '是'], ['权重指纹', '是', '是', '是'], ['创作者钱包', '是', '是', '是'], ['持币人和成交', '是', '是', '是']]),
      '创作者可以随时公开模型结构、训练数据或权重。机器不公开其中任何一项。',
      gpuScope('zh'),
    ]],
    ['risks', '风险', [
      '模型代币不代表对模型、权重、收入或创作者的任何权利。价格由市场决定，可能归零。',
      '创作者持有权重的副本，可以公开、转让，也可以停止维护模型。',
      '封存依赖 Intel TDX 和机器软件的正确性。任何一方出现缺陷都可能暴露权重。',
      '模型可能是公开权重的原样复制或小幅修改。任何公开文件的指纹都可以按同一规则算出，再和出生证对照。',
      'Selora 核对参数个数和权重指纹，不核对质量、安全性、许可和来源。',
      '模型可能被机器卸载。模型离线期间，它的代币照常交易。',
      cfg.audit ? null : '机器软件和发行流程没有经过独立方审计。',
    ].filter(Boolean)],
    ['programs', '程序', [
      table(['项目', '地址'], [['Meteora Dynamic Bonding Curve 程序', addr(DBC)], ['Selora 手续费钱包', addr(cfg.platform)]]),
    ]],
  ],
}
