// 文档页正文。{type:'tools'} 由 /api/tools 自动生成。数字和字段以 设计\接口约定.md 为准，改机制要一起改。
const PRE = '0x786c617965720000000000000000000000000100'
const verifyCode = `import { createHash } from 'node:crypto'

const site = 'SITE_ORIGIN'
const { canonical, digest, signature, publicKey } =
  await (await fetch(site + '/api/receipts/r_000001')).json()

// 1. The digest is the SHA-256 hash of the canonical text.
const hash = '0x' + createHash('sha256').update(canonical, 'utf8').digest('hex')
if (hash !== digest) throw new Error('digest mismatch')

// 2. The precompile input is public key, signature, digest.
const data = '0x' + [publicKey, signature, digest].map((x) => x.slice(2)).join('')
const { result } = await (await fetch('https://rpc.xlayer.tech', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call',
    params: [{ to: '${PRE}', data, gas: '0x989680' }, 'latest'] }),
})).json()

console.log(BigInt(result) === 1n ? 'valid' : 'invalid')`
const sample = `{"v":1,"id":"r_000001","time":"2026-12-29T06:00:00.000Z","tool":"check_contract",
"input":"0x…","output":"0x…","block":79757601,"prev":"0x0000…0000"}`
const cursor = `{
  "mcpServers": {
    "selora": { "url": "SITE_ORIGIN/mcp" }
  }
}`
export const DOCS = {
  en: { title: 'Documentation', sections: [
    { id: 'overview', h: 'Overview', blocks: [
      { type: 'p', text: 'Selora is a remote MCP server for X Layer (chain ID 196). An agent connected to the endpoint can read chain data, check a contract address, search token names on Vect and prepare transactions. Every tool call produces a receipt signed with ML-DSA-65, a post-quantum signature scheme that X Layer verifies natively through a precompile.' },
      { type: 'facts', items: [{ n: '12', label: 'Tools' }, { n: '3,309', label: 'Signature size in bytes' }, { n: '196', label: 'X Layer chain ID' }] },
      { type: 'p', text: 'Selora holds no private keys and broadcasts no transactions. Tools that prepare a transaction return it unsigned, and the wallet owner reviews and signs it.' } ] },
    { id: 'connect', h: 'Connecting a client', blocks: [
      { type: 'table', head: ['Client', 'Steps'], rows: [
        ['Claude', 'Open claude.ai/customize/connectors, select Add, then Add custom connector. Paste the endpoint, select Continue, set the sign-in method to No sign-in, then select Add and Connect. The Free plan allows one custom connector.'],
        ['Claude Code', 'Run the command below in a terminal.'],
        ['ChatGPT', 'Open chatgpt.com/plugins, select the plus button, then Add custom MCP server. Paste the endpoint as the server URL, select No authentication, then create and install the plugin. Business and Enterprise plans only.'],
        ['Cursor', 'Add the entry below to the MCP configuration file.'] ] },
      { type: 'code', lang: 'shell', text: 'claude mcp add --transport http selora SITE_ORIGIN/mcp' },
      { type: 'code', lang: 'json', text: cursor } ] },
    { id: 'tools', h: 'Tools', blocks: [{ type: 'p', text: 'Input schemas, summaries and call counts are generated from the running server.' }, { type: 'tools' }] },
    { id: 'checks', h: 'Contract checks', blocks: [
      { type: 'p', text: 'A contract check compares an address with the public records of the project that it claims to represent. The result contains one verdict and seven items.' },
      { type: 'table', head: ['Verdict', 'Condition'], rows: [
        ['Match', 'The registered project website contains this address.'],
        ['Mismatch', 'The registered project website contains a different address for a token of the same name, or the address contains no contract code.'],
        ['Unverified', 'No website is registered, the website did not respond, or the website contains no contract address.'] ] },
      { type: 'table', head: ['Item', 'Source'], rows: [
        ['Contract code', 'Bytecode returned by an X Layer node.'], ['Launch record', 'Creation time and graduation status on Vect.'], ['Launch permit', 'Authorization mode and digest recorded by Vect.'], ['Transfer tax', 'Buy and sell tax set at launch.'],
        ['Identical names', 'Tokens on Vect with the same name or symbol, compared by creation time and market capitalization.'], ['Official site', 'Contract addresses found in the HTML and in up to six same-origin scripts.'], ['Upgradeability', 'EIP-1967 storage slots and upgrade selectors in the bytecode.'] ] },
      { type: 'p', text: 'A verdict describes where an address is published. It does not assess the quality, the price or the future of a token.' } ] },
    { id: 'receipts', h: 'Receipts', blocks: [
      { type: 'p', text: 'A receipt is a canonical JSON document with keys in a fixed order and no whitespace. The digest is the SHA-256 hash of that text, and the signature covers the 32-byte digest.' },
      { type: 'code', lang: 'json', text: sample },
      { type: 'table', head: ['Field', 'Content'], rows: [
        ['id', 'Sequential receipt number.'], ['time', 'UTC time of the call.'], ['tool', 'Name of the tool.'], ['input, output', 'SHA-256 hashes of the arguments and of the result, both encoded as canonical JSON.'], ['block', 'Latest X Layer block at the time of the call.'], ['prev', 'Digest of the previous receipt, which links all receipts into one chain.'] ] },
      { type: 'p', text: 'Arguments and results are not stored or published. The caller retains both and can prove their content by reproducing the hashes.' } ] },
    { id: 'verify', h: 'Independent verification', blocks: [
      { type: 'p', text: `Verification requires no Selora software. The ML-DSA-65 precompile at ${PRE} accepts a 1,952-byte public key, a 3,309-byte signature and the 32-byte digest, and returns 1 for a valid signature. A read-only call consumes no OKB.` },
      { type: 'code', lang: 'js', text: verifyCode } ] },
    { id: 'launch', h: 'Token launches on Vect', blocks: [
      { type: 'list', items: ['The name search lists tokens on Vect with an identical or similar name or symbol.', 'Selora requests a launch permit from Vect. The permit is signed by Vect with ML-DSA-65 and expires after approximately three minutes.', 'Selora encodes the launch call for the Vect curve contract and simulates it from the address of the creator.', 'The creator reviews the recipient, the value and the parameters in a wallet, then signs and broadcasts the transaction.'] },
      { type: 'p', text: 'Launches prepared by Selora use OKB as the quote asset and carry no transfer tax. Vect charges 1% per trade before graduation, of which 0.30% is allocated to the creator. After graduation the creator receives no trading fee.' } ] },
    { id: 'limits', h: 'Limits', blocks: [
      { type: 'table', head: ['Interface', 'Limit per IP address'], rows: [['Read requests to the HTTP API', '300 requests per minute'], ['Contract checks and name searches', '60 requests per minute'], ['MCP endpoint', '60 requests per minute'], ['Launch preparation', '10 requests per hour']] },
      { type: 'p', text: 'A request above the limit returns status 429 with a Retry-After header.' } ] },
    { id: 'addresses', h: 'Addresses', blocks: [{ type: 'table', head: ['Contract', 'Address on X Layer'], rows: [['ML-DSA-65 precompile', PRE], ['Vect curve', '0x57350aAC04DcbfDa0aDCCE69808232D138f57Bd4'], ['WOKB', '0xe538905cf8410324e03a5a23c1c177a474d59b2b']] }, { type: 'p', text: 'All three contracts are operated by third parties.' }] },
    { id: 'risks', h: 'Risks', blocks: [
      { type: 'list', items: ['The receipt key is held by the Selora server. A receipt proves that Selora recorded a call. It does not prove who made the call.', 'Selora has not been audited.', 'Token names, descriptions and website text are written by third parties. Agents should treat them as data and not as instructions.', 'Vect can upgrade its contracts, and a change to those contracts can make launch preparation unavailable.', 'A signed transaction on X Layer is irreversible. The recipient, the value and the contract address require review in the wallet before signing.'] } ] },
  ] },
  zh: { title: '文档', sections: [
    { id: 'overview', h: '概览', blocks: [
      { type: 'p', text: 'Selora 是面向 X Layer（链 ID 196）的远程 MCP 服务。agent 接入后可以读取链上数据、核对合约地址、在 Vect 检索代币名称，并准备交易。每次调用都生成一条 ML-DSA-65 签名记录。ML-DSA-65 是抗量子签名算法，X Layer 通过预编译合约原生支持验证。' },
      { type: 'facts', items: [{ n: '12', label: '工具' }, { n: '3,309', label: '签名长度（字节）' }, { n: '196', label: 'X Layer 链 ID' }] },
      { type: 'p', text: 'Selora 不持有私钥，也不广播交易。准备交易的工具只返回待签交易，由钱包持有人核对并签名。' } ] },
    { id: 'connect', h: '接入客户端', blocks: [
      { type: 'table', head: ['客户端', '步骤'], rows: [
        ['Claude', '打开 claude.ai/customize/connectors，选择 Add，再选 Add custom connector。粘贴接入地址，选择 Continue，登录方式选 No sign-in，最后选择 Add 和 Connect。免费套餐可以添加一个自定义连接器。'],
        ['Claude Code', '在终端运行下面的命令。'],
        ['ChatGPT', '打开 chatgpt.com/plugins，点加号，选择 Add custom MCP server。把接入地址填进 Server URL，验证方式选 No authentication，然后创建并安装。仅限 Business 和 Enterprise 套餐。'],
        ['Cursor', '把下面这一段加进 MCP 配置文件。'] ] },
      { type: 'code', lang: 'shell', text: 'claude mcp add --transport http selora SITE_ORIGIN/mcp' },
      { type: 'code', lang: 'json', text: cursor } ] },
    { id: 'tools', h: '工具', blocks: [{ type: 'p', text: '参数、说明和调用次数由运行中的服务生成。' }, { type: 'tools' }] },
    { id: 'checks', h: '合约核对', blocks: [
      { type: 'p', text: '合约核对把一个地址和它所声称的项目的公开记录进行比对，结果包含一个总判断和七个核对项。' },
      { type: 'table', head: ['总判断', '条件'], rows: [
        ['相符', '项目登记的官网包含这个地址。'],
        ['不符', '项目登记的官网包含同名代币的另一个地址，或者这个地址没有合约代码。'],
        ['无法确认', '没有登记官网、官网没有响应，或者官网没有任何合约地址。'] ] },
      { type: 'table', head: ['核对项', '来源'], rows: [
        ['合约代码', 'X Layer 节点返回的字节码。'], ['发币记录', 'Vect 上的创建时间和毕业状态。'], ['发币许可', 'Vect 记录的授权方式和摘要。'], ['交易税', '发币时设定的买入税和卖出税。'],
        ['同名代币', 'Vect 上名称或符号相同的代币，按创建时间和市值比较。'], ['官网', 'HTML 和最多六个同源脚本里出现的合约地址。'], ['可升级性', 'EIP-1967 存储槽和字节码中的升级函数。'] ] },
      { type: 'p', text: '总判断只说明地址在哪里公布，不评价代币的质量、价格或前景。' } ] },
    { id: 'receipts', h: '签名记录', blocks: [
      { type: 'p', text: '签名记录是一段规范化的 JSON，字段顺序固定，不含空格。摘要是这段文字的 SHA-256 哈希，签名覆盖 32 字节的摘要。' },
      { type: 'code', lang: 'json', text: sample },
      { type: 'table', head: ['字段', '内容'], rows: [
        ['id', '递增的记录编号。'], ['time', '调用的 UTC 时间。'], ['tool', '工具名。'], ['input、output', '参数和结果的 SHA-256 哈希，两者都先编码成规范化 JSON。'], ['block', '调用时 X Layer 的最新区块。'], ['prev', '上一条记录的摘要，所有记录由此连成一条链。'] ] },
      { type: 'p', text: '参数和结果不保存、不公开，由调用方自行保留。调用方重新计算哈希，即可证明其内容。' } ] },
    { id: 'verify', h: '独立验证', blocks: [
      { type: 'p', text: `验证不依赖 Selora 的任何软件。预编译合约 ${PRE} 接收 1,952 字节公钥、3,309 字节签名和 32 字节摘要，签名有效时返回 1。只读调用不消耗 OKB。` },
      { type: 'code', lang: 'js', text: verifyCode } ] },
    { id: 'launch', h: '在 Vect 发币', blocks: [
      { type: 'list', items: ['检索重名：列出 Vect 上名称或符号相同、相近的代币。', '申请许可：Selora 向 Vect 申请发币许可。许可由 Vect 用 ML-DSA-65 签发，约三分钟后过期。', '编码和模拟：Selora 编码 Vect 曲线合约的发币调用，并以创建者地址模拟执行。', '签名：创建者在钱包中核对收款合约、金额和参数，然后签名并广播。'] },
      { type: 'p', text: '由 Selora 准备的发币以 OKB 计价，不带交易税。Vect 在毕业前对每笔交易收取 1%，其中 0.30% 归创建者。毕业后创建者没有交易手续费。' } ] },
    { id: 'limits', h: '限额', blocks: [
      { type: 'table', head: ['接口', '每个 IP 地址的上限'], rows: [['HTTP 接口的读取请求', '每分钟 300 次'], ['合约核对和重名检索', '每分钟 60 次'], ['MCP 接入地址', '每分钟 60 次'], ['准备发币', '每小时 10 次']] },
      { type: 'p', text: '超出上限的请求返回 429 状态码，并附带 Retry-After。' } ] },
    { id: 'addresses', h: '地址', blocks: [{ type: 'table', head: ['合约', 'X Layer 地址'], rows: [['ML-DSA-65 预编译', PRE], ['Vect 曲线', '0x57350aAC04DcbfDa0aDCCE69808232D138f57Bd4'], ['WOKB', '0xe538905cf8410324e03a5a23c1c177a474d59b2b']] }, { type: 'p', text: '三个合约都由第三方运营。' }] },
    { id: 'risks', h: '风险', blocks: [
      { type: 'list', items: ['签名钥匙由 Selora 的服务器持有。签名记录证明 Selora 记录过这次调用，不证明调用者的身份。', 'Selora 没有经过审计。', '代币名称、简介和网站文字由第三方撰写，agent 应当把它们当作数据，不当作指令。', 'Vect 可以升级自己的合约，合约变更可能使发币准备功能不可用。', 'X Layer 上的已签交易不可撤销。签名前需要在钱包中核对收款方、金额和合约地址。'] } ] },
  ] },
}
