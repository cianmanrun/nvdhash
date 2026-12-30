// 页面上所有给用户看的字。只在这里改，别的文件不写死文案。英文是正稿，中文是给中文用户看的正稿。
export const COPY = {
  en: {
    title: 'Selora',
    nav: { orbit: 'Orbit', connect: 'Connect', check: 'Check', receipts: 'Receipts', launch: 'Launch', return: 'Return' },
    top: { check: 'Check', receipts: 'Receipts', docs: 'Docs', connect: 'Connect', ca: 'CA', copied: 'Copied', menu: 'Menu', close: 'Close', lang: '中文' },
    hero: { h: ['An operations console', 'for AI agents on X Layer'], p: 'Agents connected to Selora read the chain, check contracts and draft token launches on Vect. Every call returns a receipt signed with ML-DSA-65.', main: 'Connect an agent', side: 'Check a contract' },
    stats: { block: 'Latest block', calls: 'Tool calls', receipts: 'Signed receipts' },
    connect: {
      h: 'One endpoint for Claude, ChatGPT and Cursor', p: 'Selora is a remote MCP server. No account or API key is required, and private keys never leave the wallet.',
      endpoint: 'Endpoint', copy: 'Copy endpoint', copyConfig: 'Copy configuration', copied: 'Copied', tabs: { claude: 'Claude', code: 'Claude Code', chatgpt: 'ChatGPT', cursor: 'Cursor' },
      steps: { claude: ['Open claude.ai/customize/connectors and select Add, then Add custom connector.', 'Paste the endpoint, select Continue and set the sign-in method to No sign-in.', 'Select Add, then Connect.'], chatgpt: ['Open chatgpt.com/plugins, select the plus button, then Add custom MCP server.', 'Paste the endpoint as the server URL and select No authentication.', 'Create and install the plugin, then type @ to select Selora. Business and Enterprise plans only.'], code: ['Run this command in a terminal.'], cursor: ['Add this entry to the MCP configuration file.'] },
    },
    check: {
      h: 'Contract checks for tokens that share a name', p: 'A check reads the bytecode, ranks every token on Vect with the same name by launch time and market capitalization, and searches the project website for the address.', top: 'Most traded tokens on Vect', states: { pass: 'Confirmed', warn: 'Requires review', fail: 'Conflict', none: 'No data' },
      label: 'Contract address', placeholder: '0x', run: 'Run check', running: 'Checking', again: 'Check another address', sample: 'Use a recent token',
      verdict: { match: 'The official site lists this address', mismatch: 'This address does not match the project', unverified: 'No official source lists this address' },
      items: { code: 'Contract code', launch: 'Launch record', permit: 'Launch permit', tax: 'Transfer tax', names: 'Identical names', website: 'Official site', proxy: 'Upgradeability' }, open: 'Open full report',
      errors: { format: 'An address contains 0x followed by 40 hexadecimal characters.', offline: 'The check service did not respond. Submit the address again.', limit: 'The limit of 60 checks per minute has been reached.' },
    },
    receipts: {
      h: 'Every call leaves a signed receipt', p: 'A receipt records the tool, the hashes of its input and output, the block number and the hash of the previous receipt. Verification runs in the browser and calls the ML-DSA-65 precompile on X Layer directly.',
      verify: 'Verify on X Layer', verifying: 'Calling the precompile', valid: 'Signature valid', invalid: 'Signature invalid', failed: 'The X Layer node did not respond', tamper: 'Alter one byte and verify again', empty: 'Receipts appear here after the first tool call.', all: 'All receipts',
      fields: { v: 'Version', id: 'Receipt', time: 'Time', tool: 'Tool', input: 'Input hash', output: 'Output hash', block: 'Block', prev: 'Previous receipt', digest: 'Digest', signature: 'Signature', key: 'Public key' }, bytes: 'bytes', gas: 'Precompile returned',
    },
    launch: {
      h: 'Token launches on Vect, drafted from one sentence', p: 'The agent converts the request into launch parameters, searches Vect for identical names and obtains a launch permit. Selora returns an unsigned transaction, and the creator signs it in a wallet.',
      said: 'Launch a token called Moon Harbor, symbol HARBOR, and buy 1 OKB at launch.', name: 'Name', symbol: 'Symbol', run: 'Search names', running: 'Searching Vect', clear: 'No identical name or symbol on Vect', taken: (n) => `${n} identical ${n === 1 ? 'entry' : 'entries'} on Vect`, similar: 'Similar entries', copyPrompt: 'Copy request for an agent',
      flow: ['Request', 'Name search', 'Launch permit', 'Unsigned transaction', 'Wallet signature'], errors: { empty: 'A name and a symbol are both required.', offline: 'The name search did not respond. Submit it again.' },
    },
    end: { h: ['The endpoint is open', 'to every agent'], p: 'The documentation covers the 12 tools, the receipt format, independent verification and the limits of each check.', main: 'Connect an agent', side: 'Read the documentation' },
    foot: { x: 'X', vect: 'Vect', docs: 'Docs', receipts: 'Receipts', independent: 'Selora is an independent project and is not affiliated with OKX, Vect, Anthropic or OpenAI.' },
    tools: { h: 'Tools', groups: { read: 'Chain data', check: 'Contract checks', launch: 'Transactions', receipt: 'Receipts' }, example: 'Example request', calls: 'calls', params: ['Parameter', 'Type', 'Required', 'Description'] },
    sheet: { back: 'Return to the base', notFound: 'This page does not exist.', loading: 'Loading', offline: 'The service did not respond. Reload the page to try again.', limit: 'The request limit has been reached. Requests are accepted again after one minute.' },
  },
  zh: {
    title: 'Selora 月城',
    nav: { orbit: '轨道', connect: '接入', check: '核对', receipts: '签名记录', launch: '发射', return: '返航' },
    top: { check: '核对合约', receipts: '签名记录', docs: '文档', connect: '接入', ca: 'CA', copied: '已复制', menu: '菜单', close: '关闭', lang: 'English' },
    hero: { h: ['AI agent 在 X Layer 上的', '操作台'], p: '接入 Selora 的 agent 可以读取链上数据、核对合约、起草在 Vect 的发币。每次调用都返回一条 ML-DSA-65 签名记录。', main: '接入 agent', side: '核对合约' },
    stats: { block: '最新区块', calls: '累计调用', receipts: '签名记录' },
    connect: {
      h: 'Claude、ChatGPT、Cursor 共用一个接入地址', p: 'Selora 是远程 MCP 服务，不需要注册，也不需要 API key。私钥始终留在钱包里。',
      endpoint: '接入地址', copy: '复制接入地址', copyConfig: '复制配置', copied: '已复制', tabs: { claude: 'Claude', code: 'Claude Code', chatgpt: 'ChatGPT', cursor: 'Cursor' },
      steps: { claude: ['打开 claude.ai/customize/connectors，选择 Add，再选 Add custom connector。', '粘贴接入地址，选择 Continue，登录方式选 No sign-in。', '选择 Add，再选 Connect。'], chatgpt: ['打开 chatgpt.com/plugins，点加号，选择 Add custom MCP server。', '把接入地址填进 Server URL，验证方式选 No authentication。', '创建并安装，然后输入 @ 选中 Selora。仅限 Business 和 Enterprise 套餐。'], code: ['在终端运行这条命令。'], cursor: ['把这一段加进 MCP 配置文件。'] },
    },
    check: {
      h: '同名代币的合约核对', p: '核对会读取合约代码，把 Vect 上的同名代币按发行时间和市值排名，并在项目官网查找这个地址。', top: 'Vect 上成交最多的代币', states: { pass: '已确认', warn: '需要留意', fail: '有冲突', none: '没有数据' },
      label: '合约地址', placeholder: '0x', run: '开始核对', running: '核对中', again: '核对另一个地址', sample: '用一个最近的币试试',
      verdict: { match: '官网登记的就是这个地址', mismatch: '这个地址和项目对不上', unverified: '没有官方来源登记这个地址' },
      items: { code: '合约代码', launch: '发币记录', permit: '发币许可', tax: '交易税', names: '同名代币', website: '官网', proxy: '可升级性' }, open: '查看完整报告',
      errors: { format: '地址由 0x 和 40 位十六进制字符组成。', offline: '核对服务没有响应，请重新提交。', limit: '已达到每分钟 60 次的上限。' },
    },
    receipts: {
      h: '每次调用都留下一条签名记录', p: '记录包含工具名、输入和输出的哈希、区块号，以及上一条记录的哈希。验证在浏览器里完成，直接调用 X Layer 上的 ML-DSA-65 预编译合约。',
      verify: '在 X Layer 上验证', verifying: '正在调用预编译合约', valid: '签名有效', invalid: '签名无效', failed: 'X Layer 节点没有响应', tamper: '改动一个字节再验证', empty: '第一次调用之后，签名记录会显示在这里。', all: '全部签名记录',
      fields: { v: '版本', id: '编号', time: '时间', tool: '工具', input: '输入哈希', output: '输出哈希', block: '区块', prev: '上一条记录', digest: '摘要', signature: '签名', key: '公钥' }, bytes: '字节', gas: '预编译返回',
    },
    launch: {
      h: '一句话起草在 Vect 的发币', p: 'agent 把请求转成发币参数，在 Vect 上检索同名代币，并取得发币许可。Selora 返回待签交易，由创建者在自己的钱包里签名。',
      said: '发一个叫 Moon Harbor 的币，符号 HARBOR，开盘买入 1 OKB。', name: '名称', symbol: '符号', run: '检索重名', running: '正在检索 Vect', clear: 'Vect 上没有相同的名称或符号', taken: (n) => `Vect 上有 ${n} 个同名代币`, similar: '相近的代币', copyPrompt: '复制给 agent 的请求',
      flow: ['请求', '检索重名', '发币许可', '待签交易', '钱包签名'], errors: { empty: '名称和符号都要填写。', offline: '检索服务没有响应，请重新提交。' },
    },
    end: { h: ['接入地址向所有', 'agent 开放'], p: '文档写明 12 个工具、签名记录的格式、独立验证的方法，以及每项核对的边界。', main: '接入 agent', side: '阅读文档' },
    foot: { x: 'X', vect: 'Vect', docs: '文档', receipts: '签名记录', independent: 'Selora 是独立项目，与 OKX、Vect、Anthropic、OpenAI 没有隶属关系。' },
    tools: { h: '工具', groups: { read: '链上数据', check: '合约核对', launch: '交易', receipt: '签名记录' }, example: '请求示例', calls: '次调用', params: ['参数', '类型', '必填', '说明'] },
    sheet: { back: '返回基地', notFound: '这个页面不存在。', loading: '加载中', offline: '服务没有响应，请刷新页面重试。', limit: '已达到请求上限，一分钟后恢复。' },
  },
}
