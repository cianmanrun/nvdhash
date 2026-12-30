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
      'Paramis is a launchpad for AI models with sealed weights. A creator submits a model file to a machine that runs inside trusted hardware. The machine counts the parameters of the model and signs the count. The creator then mints a token whose supply equals that count.',
      'The weights are not published. The public record of a model consists of its parameter count, a commitment to its weights, its token and the answers it returns. Each answer is signed by the machine that produced it.',
    ]],
    ['launch', 'Launch flow', [
      { l: ['The creator selects a model file in GGUF format. The browser reads the file header and displays the parameter count. No data leaves the device at this step.', proofStep('en', 'The browser requests the hardware attestation of a machine and verifies it. Verification covers the processor signature chain, the measurement of the machine software and the public key of the machine.'), 'The browser encrypts the file to the machine and uploads it in authenticated chunks. The creator signs the upload with a wallet.', 'The machine decrypts the file in memory, counts the parameters, computes the commitment and signs a certificate.', 'The creator signs the launch. It creates the token with a supply equal to the parameter count, opens the bonding curve and records the certificate in a memo.', 'The machine loads the model and serves it through a public endpoint.'] },
      cfg.kit ? `A creator without a model file can produce one from open weights with the <a href="${cfg.kit}" target="_blank" rel="noopener">Paramis model kit</a>. The kit fine-tunes or merges a base model and prints the parameter count of the result.` : null,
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
      'Paramis runs no benchmark and publishes no score or ranking. The capability of a model is established by the parties that test it.',
      'Each model answers through an OpenAI-compatible endpoint. Existing evaluation tools can use the endpoint without modification.',
      'Each answer carries a receipt: an Ed25519 signature by the machine over the commitment of the model, the digest of the request, the digest of the answer and a timestamp. A receipt proves that the model with that commitment produced that answer.',
      'Requests are rate-limited. The machine does not log requests or answers.',
    ]],
    ['market', 'Market and fees', [
      'A model token opens on a bonding curve of the Meteora Dynamic Bonding Curve program, quoted in SOL. When the curve reaches its graduation threshold, trading pauses until the liquidity is moved to a Meteora DAMM v2 pool and locked. In wallet mode, anyone can review the quote on the model page and pay for the migration. This payment is voluntary and does not earn a reward.',
      'Paramis deploys no program that holds user funds. The curve, the pool and the fee accounts belong to the Meteora programs.',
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
      'Paramis verifies the parameter count and the commitment. It does not verify quality, safety, licensing or origin.',
      'A model can be unloaded from the machine. Its token continues to trade while the model is offline.',
      cfg.audit ? null : 'The machine software and the launch flow have not been audited by an independent party.',
    ].filter(Boolean)],
    ['programs', 'Programs', [
      table(['Item', 'Address'], [['Meteora Dynamic Bonding Curve program', addr(DBC)], ['Paramis fee wallet', addr(cfg.platform)]]),
    ]],
  ],
}
