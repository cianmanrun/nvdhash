// 全站的字都在这里。同一样东西只用一个叫法：encrypted balance 加密余额、owner view 本人视角、chain view 链上视角、relayer 代发方
export const copy = {
  en: {
    nav: { lab: 'AI Lab', creator: 'Creator', market: 'Market', launch: 'Launch', ask: 'Ask', trade: 'Trade', orders: 'Orders', balance: 'Balance', docs: 'Docs', search: 'Search', connect: 'Connect wallet', menu: 'Menu' },
    view: { owner: 'Creator view', chain: 'Public view', hidden: 'Not recorded on chain' },
    title: { model: '{s} · Paramis', creator: 'Creator · Paramis', models: 'Market · Paramis', launch: 'Launch · Paramis', ask: 'Ask · Paramis', home: 'Paramis · Launchpad for AI models with sealed weights', trade: '{s} · Paramis', orders: 'Orders · Paramis', balance: 'Balance · Paramis', docs: 'Docs · Paramis' },
    hero: { h: 'Private trading on Solana', p: 'Deposits become an encrypted balance. Orders execute from the Paramis program, and the chain records the trade without the trader.', buy: 'Buy', wallet: 'Wallet', after: 'Balance after', amount: 'Amount', go: 'Review order' },
    record: {
      h: 'One order, two records', p: 'The Paramis program appears on Solana as the buyer. The wallet, the remaining balance and the link between two orders are readable only with the owner’s key.',
      cols: ['Field', 'Owner', 'Solana'],
      rows: [['Buyer', '7xKq…9fRd', 'Paramis program'], ['Token', '{s}', '{s}'], ['Amount paid', '2.00 SOL', '2.00 SOL'], ['Balance after', '2.80 SOL', '0x51c0…e27b', 'commitment'], ['Previous orders', '14 orders', 'No link recorded']],
      note: 'Deposits and withdrawals are public. An amount that leaves shortly after an equal amount enters can be matched to it.',
    },
    line: {
      h: 'Orders in one sentence', p: 'The sentence is parsed on the device. Only the order terms and the proof leave the browser.',
      eg: ['Buy 2 SOL of {a} if the market cap falls to {l}', 'Sell half of {a} at a market cap of {h}', 'Buy 0.5 SOL of {b} within 24h'],
      tags: { side: 'Side', amount: 'Amount', token: 'Token', trigger: 'Trigger', expiry: 'Expiry' }, go: 'Review order', label: 'Order sentence',
      miss: { side: 'Specify buy or sell.', amount: 'Specify an amount.', token: 'Specify a token.', trigger: 'Specify the trigger market cap or price.' },
      bad: { ambiguous: '{n} tokens match this name. Select one:', zero_amount: 'The amount must exceed zero.', too_long: 'The sentence exceeds 280 characters.', unknown_token: 'No token matches this name.', type_conflict: 'The order type conflicts with the trigger. A limit buys below or sells above the current price.', direction_conflict: 'The trigger direction conflicts with the current price.', multiple_tokens: 'An order accepts one token.', multiple_amounts: 'An order accepts one amount.', ambiguous_trigger: 'Specify whether the trigger is a market cap or a price.', invalid_trigger: 'The trigger value is invalid.', unknown_word: 'Part of the sentence was not recognized.', other: 'This order could not be parsed.' },
    },
    ask: {
      h: 'Private AI without an account', p: 'Questions are encrypted in the browser and decrypted only inside attested hardware. Payment comes from the encrypted balance and identifies neither a wallet nor a person.',
      ph: 'Enter a question', send: 'Send', stop: 'Stop', model: 'Model', rate: '${a} input and ${b} output per million tokens', server: 'Server view', wire: 'Ciphertext, {n} bytes',
      eg: ['Review an employment contract for unusual clauses', 'Explain the results of a blood test', 'Buy 1 SOL of {a} if the market cap falls to {l}'],
      credit: 'Session credit', free: 'Daily allowance', spent: 'Spent', none: 'No open session', open: 'Open session', add: 'Add credit', close: 'Close and refund', closed: 'The unused credit returned to the encrypted balance.', claim: 'Claim daily allowance', claimP: 'Available to locked $PARAMIS balances. The claim proves the lock without identifying it.',
      pay: { h: 'Open an AI session', p: 'The amount leaves the encrypted balance and funds a meter on Solana. The unused part returns to the encrypted balance when the session closes.' },
      hw: { h: 'Hardware attestation', run: 'Verify', wait: 'Verifying', ok: 'Verified', bad: 'Failed', y: 'Valid', n: 'Invalid', na: 'Not verifiable', p: 'This browser requests the attestation report and verifies it without the Paramis server.', vmNote: 'This machine is a confidential VM operated by Paramis. Its attestation does not include a measurement of the machine software.', k: { nonce: 'Nonce from this browser', chip: 'Processor signature chain', debug: 'Debug mode disabled', key: 'Encryption key bound to the report', boot: 'Boot measurements', gpu: 'GPU attestation', code: 'Software measurement' } },
      steps: { search_token: 'Token search', token_market: 'Market data', token_candles: 'Price history', token_trades: 'Recent trades', inspect_token: 'Holders, authorities and liquidity', my_positions: 'Encrypted balance, read on this device', propose_order: 'Order terms' }, order: 'Proposed order',
      err: { ATTESTATION: 'The hardware attestation is invalid. The question was not sent.', CREDIT: 'The session credit is exhausted.', OVERCHARGE: 'The server requested more than the recorded usage. The session was stopped.', AI_UNAVAILABLE: 'The model is temporarily unavailable.', STREAM: 'The connection was interrupted. The session was closed and the unused credit was refunded.', SESSION: 'The session has expired. Open a new session to continue.', STEP_LIMIT: 'The question required more than eight lookups and was stopped.', RATE_LIMIT: 'Too many requests. Send the question again in one minute.', other: 'The question could not be completed.' },
    },
    pad: {
      h: 'Launch your first model coin', p: 'A model launches on Paramis with sealed weights and a token supply equal to its parameter count. Each answer it returns is signed by the machine that runs it.',
      cta: { launch: 'Launch', trade: 'Trade now' }, labs: 'open weights',
      file: 'Weights', params: 'Parameters', supply: 'Token supply', select: 'Select file', local: 'The file is read on this device. Nothing is uploaded at this step.',
      err: { FORMAT: 'The file is not a valid GGUF model.', VERSION: 'This GGUF version is not supported.', other: 'The file could not be read.' },
      steps: { h: 'From a model file to a market', p: 'A launch requires one model file and one wallet.', list: [
        ['Seal', 'The browser verifies the hardware attestation of the machine and encrypts the model file to it. The file is decrypted only inside the machine.', 'TDX'],
        ['Count', 'The machine counts the parameters, computes a commitment to the weights and signs both in a certificate.', '1 : 1'],
        ['Launch', 'The creator mints a token with a supply equal to the parameter count. The token opens on a bonding curve quoted in SOL.', 'SOL'],
        ['Run', 'The machine loads the model and serves it through a public endpoint. Each answer carries a signed receipt.', 'Signed'],
      ] },
      rule: { h: 'The parameter count is the supply', p: ['One token corresponds to one parameter. The parameter count is the total number of elements across all tensors in the model file.', 'Quantization changes the size of an element and leaves the count unchanged. Any party with the same file obtains the same count.'], cols: ['Public model', 'Parameters', 'Token supply'], rows: [['SmolLM2 1.7B', '1,711,376,384', '1,711,376,384'], ['Qwen3 0.6B', '596,049,920', '596,049,920']], note: 'Counts are read from the public GGUF file of each model.' },
      record: { h: 'Public market, sealed weights', p: 'The weights remain with the creator and inside the machine. The parameter count, the commitment and every answer are public and verifiable.', cols: ['Field', 'Creator', 'Public'],
        rows: [['Weights', 'Model file', 'Not disclosed'], ['Parameter count', 'Counted from the file', 'Signed by the machine'], ['Commitment', 'Reproducible from the file', 'Recorded on Solana'], ['Token supply', 'Equal to the parameter count', 'Verifiable on Solana'], ['Answers', 'Produced by the machine', 'Returned with a signed receipt']],
        note: 'A creator can disclose the architecture, the training data or the weights at any time. The machine discloses none of them.' },
      cert: { h: 'Certificate and attestation', p: ['The machine signs a certificate for each model. The launch transaction records it in a memo, and any party can compare the parameter count with the token supply.', 'The signing key of the machine is bound to an Intel TDX report. The browser verifies the report before a model file is sent.'], a: 'Certificate', b: 'Launch memo',
        chain: [['Intel root key', 'Signs the processor certificate chain'], ['TDX report', 'Carries the measurement of the machine software'], ['Machine key', 'Derived inside the measured machine'], ['Certificate and receipts', 'Signed with the machine key']] },
      board: { h: 'Market', p: 'Each token has a supply equal to the parameter count of its model.', cols: ['Model', 'Parameters', 'Market cap', '24h', '24h volume', 'Curve', 'Machines'], grad: 'Graduated', empty: 'No model has launched.', none: 'No model matches the search.', find: 'Search by name, symbol or mint address',
        sort: { mcap: 'Market cap', new: 'Newest', volume: '24h volume', params: 'Parameters', curve: 'Closest to graduation' }, show: { all: 'All', curve: 'Bonding curve', grad: 'Graduated' } },
      test: { h: 'Evaluation is open', p: 'Paramis runs no benchmark and publishes no score. Each model answers through an OpenAI-compatible endpoint, and each answer is signed by the machine that produced it. Results published by any party can be verified against the commitment of the model.',
        rows: [['Endpoint', 'OpenAI-compatible'], ['Receipts', 'Ed25519, signed by the machine'], ['Hardware', 'Intel TDX, verified in the browser'], ['Scores published by Paramis', 'None']], more: 'Evaluation and receipts' },
      end: { h: 'Protocol documentation', go: 'Read the docs' },
    },
    launch: {
      machine: 'Machine', machineHint: 'The machine class determines the hardware and the scope of the attestation.',
      cls: {
        cpu: { t: 'CPU · Intel TDX', d: 'The machine runs a measured image. The attestation covers the processor and the machine software, and the operator has no shell access.' },
        gpu: { t: 'NVIDIA H100 · Intel TDX', d: 'The machine is a confidential VM operated by Paramis. The attestation covers the processor, the boot measurements and the GPU. It does not cover the machine software, and the operator has administrator access.' }
      },
      onlineGpu: 'GPU machines online', gpuName: 'NVIDIA H100',
      h: 'Launch a model', p: 'The model file is encrypted in this browser and sent to an attested machine. The parameter count determines the token supply.',
      s1: 'Model file', s2: 'Token details', s4: 'Author and links', s5: 'Creator purchase', sum: 'Launch summary', drop: 'Select or drop a GGUF file', fileHint: 'GGUF v3, up to 32 GiB for local inspection', change: 'Select another file', size: 'File size',
      fixed: 'The name, the symbol and the supply cannot be changed after launch.', name: 'Name', symbol: 'Symbol', image: 'Image', choose: 'Select a PNG, JPEG or WebP', imageHint: 'Square image, up to 4 MB', about: 'Description', aboutPh: 'Information the creator chooses to disclose', optional: 'Optional',
      linksHint: 'Optional. The links identify the author of the model and are stored in the token metadata.', hf: 'Hugging Face', gh: 'GitHub', x: 'X', site: 'Website',
      ph: { name: 'e.g. Paramis X', symbol: 'e.g. TNSX', hf: 'https://huggingface.co/author', gh: 'https://github.com/author', x: 'https://x.com/project', site: 'https://' }, max: { name: 'Maximum 32 bytes in UTF-8', symbol: 'Maximum 10 letters or digits' },
      buyHint: 'Optional. The purchase executes in the launch transaction, before any other order.', amount: 'Amount', noBuy: 'None', decimals: 'Decimals', quote: 'Quote asset', cost: 'Account rent and network fees', online: 'Machines online', prepay: 'Prepaid machine time', prepayV: '{gb} GB × {d} day', total: 'Total at launch', resume: 'A launch by this wallet is incomplete.', resumeGo: 'Continue the launch', resumeWsol: 'The wrapped SOL reserved for the creator purchase must remain in the wallet until the launch is complete.', costChanged: 'The launch cost has changed. The new total is shown above.', pendingError: 'The incomplete launch could not be loaded.',
      go: 'Encrypt and upload', connect: 'Connect wallet', risk: 'A model token carries no claim on the model, its weights or its creator. Its price can fall to zero.',
      err: { file: 'Select a GGUF model file.', name: 'Enter a name.', symbol: 'Enter a symbol of 2 to 10 letters or digits.', image: 'Select an image.', big: 'The image exceeds 4 MB.', hf: 'Enter a Hugging Face link that begins with https://huggingface.co/.', gh: 'Enter a GitHub link that begins with https://github.com/.', x: 'Enter an X link that begins with https://x.com/.', site: 'Enter a website link that begins with https://.', buy: 'Enter a purchase amount in SOL.', machine: 'No machine is online. The file was not sent.' },
    },
    lobby: { official: 'Official Paramis token', trending: 'Trending', all: 'All models', grid: 'Grid view', list: 'List view', paramsN: '{n} parameters', copyCa: 'Copy mint address', copied: 'Copied' },
    model: {
      back: 'Market', bonding: 'Bonding curve', graduated: 'Graduated', price: 'Token price', mcap: 'Market cap', vol: '24h volume', liq: 'Liquidity', params: 'Parameters',
      chart: 'Chart', byPrice: 'Price', byMcap: 'Market cap', noChart: 'No price history is available for this token.', busyChart: 'Price history is temporarily unavailable.',
      swap: 'Swap', selling: 'Selling', buying: 'Buying', balance: 'Balance', flip: 'Switch direction', max: 'Max', slip: 'Slippage limit', custom: 'Custom', min: 'Minimum received', impact: 'Price impact', fee: 'Trading fee', route: 'Route', routeCurve: 'Bonding curve', routePool: 'Meteora DAMM v2 pool',
      buy: 'Buy {s}', sell: 'Sell {s}', connect: 'Connect wallet', sign: 'Confirm in the wallet', sending: 'Submitting the transaction', done: 'The order was confirmed.', view: 'View transaction',
      err: { amount: 'Enter an amount.', low: 'The amount exceeds the wallet balance.', slip: 'The price moved beyond the slippage limit. No funds were spent.', rejected: 'The wallet rejected the request.', failed: 'The transaction failed. No funds were spent.', quote: 'A quote is temporarily unavailable.' }, errMore: { timeout: 'The transaction was not confirmed in time. Its status is available on Solscan.', balance: 'The wallet balance could not be read.', slippageInput: 'Enter a slippage limit between 0.1% and 50%.', onchainFailed: 'The transaction failed on Solana. The network fee was charged.', onchainSlip: 'The price moved beyond the slippage limit. The transaction failed and the network fee was charged.' }, matchUnknown: 'The supply check is unavailable.', copyCommitment: 'Copy commitment', copyMachine: 'Copy machine key', copyEndpoint: 'Copy endpoint', holdersPartial: 'The list covers the largest token accounts only.',
      curve: 'Bonding curve progress', raised: '{a} of {b} SOL raised', gradNote: 'Liquidity migrated to a Meteora DAMM v2 pool at graduation.', migrate: { h: 'Migration pending', p: 'The bonding curve is complete. Trading resumes when the liquidity is migrated to a Meteora DAMM v2 pool. Any wallet can execute the migration.', cost: 'Network and account costs', go: 'Execute migration', busy: 'Submitting the migration', done: 'The liquidity was migrated. Trading has resumed.', taken: 'The migration was executed by another wallet.', err: 'The migration failed. No funds were spent.' },
      holders: 'Top holders', trades: 'Trades', info: 'Info', holderCols: ['Rank', 'Holder', 'Amount', 'Share', 'Value'], tradeCols: ['Time', 'Side', 'SOL', 'Amount', 'Price', 'Trader'], noHolders: 'No holder data is available.', noTrades: 'No trades have been recorded.', pool: 'Liquidity pool', curveAcct: 'Bonding curve account',
      about: 'Description', links: 'Links', creator: 'Creator', launched: 'Launched', launchTx: 'Launch transaction', supply: 'Token supply', decimals: 'Decimals', mint: 'Mint address', authorities: 'Mint and freeze authority', revoked: 'Revoked',
      cert: 'Model', commitment: 'Commitment', machine: 'Machine key', signed: 'Certificate signed', match: 'Supply equals the parameter count', versions: 'Versions', version: 'Version {n}', verify: 'Verify attestation', verifying: 'Verifying the TDX report', verified: 'Attestation verified', unverified: 'The attestation could not be verified.', offline: 'The model is offline.', endpoint: 'Endpoint', calls: 'Requests in 24h', machines: 'Machines', budget: 'Compute budget', budgetIn: 'Received', ledgerMore: { reversal: 'Reversal', trading: 'Trading fee', credit: 'Credit' }, budgetOut: 'Spent on machine time', ledger: 'Compute ledger', ledgerCols: ['Time', 'Entry', 'Amount', 'Transaction'], ledgerKinds: { prepay: 'Prepayment at launch', migration: 'Graduation fee', topup: 'Top-up', api: 'API revenue', machine: 'Machine time' }, noLedger: 'No entry has been recorded.',
      ask: 'Query the model', askPh: 'Enter a prompt', send: 'Send', receipt: 'Receipt verified', receiptBad: 'The receipt is invalid. The answer is not attributed to this model.', askErr: 'The model did not return an answer.', limit: 'The request limit has been reached.',
      missing: 'No model exists at this address.', backAll: 'View all models', ext: { solscan: 'Solscan', dex: 'DexScreener', gecko: 'GeckoTerminal' },
    },
    flow: { h: 'Launch in progress', steps: { verify: 'Verify the machine', upload: 'Encrypt and upload the model file', card: 'Count parameters and sign the certificate', prepare: 'Prepare the launch transactions', sign: 'Confirm in the wallet', confirm: 'Confirm on Solana' }, uploadPct: '{n}% uploaded', resume: 'Resume upload', cancel: 'Cancel', done: 'The model is live.', open: 'Open the model page', keep: 'This page must remain open until the launch is confirmed.',
      err: { expired: 'The transaction expired before confirmation and was not executed. No funds were deducted for it. Retry the current transaction.', unknown: 'The status of the transaction could not be verified. Do not launch again or sign a replacement. Retry to check the original signature.', attest: 'The machine attestation could not be verified. The file was not sent.', upload: 'The upload was interrupted. No token was created.', size: 'The file exceeds the size limit of the machine.', load: 'The machine could not load this model. No token was created.', exists: 'This model has already been launched.', balance: 'The wallet balance does not cover the launch cost.', rejected: 'The wallet rejected the request. No token was created.', confirm: 'The transaction was not confirmed. The wallet history shows whether it was submitted.', other: 'The launch could not be completed.' } }, flowMore: { leave: 'A launch is in progress. Leaving this page stops the upload.', retrySecond: 'Retry the second transaction', partial: 'The first transaction was confirmed and the second was not. No token was created. The second transaction can be retried.', duplicateUpload: 'The machine already holds this model. Its on-chain status could not be determined.', card: 'The certificate returned by the machine could not be verified. No token was created.', storage: 'Upload progress cannot be saved in this browser. An interrupted upload restarts from the beginning.', nameLong: 'The name exceeds 32 bytes.', symbolLong: 'The symbol exceeds 10 bytes.', about: 'The description exceeds the length limit or contains control characters.' },
    fees: { trading: 'Trading fee on the curve and in the pool', protocol: 'Meteora protocol share', creator: 'Creator share', platform: 'Paramis share', migration: 'Graduation fee', migrationV: '{n}% of the SOL raised, assigned to the compute budget of the model', prepay: 'Prepaid machine time at launch', prepayV: '{n} SOL per GB per day, {d} day', cost: 'Account rent and network fees at launch', costV: 'About {n} SOL' },
    admin: { hidden: 'Hidden', h: 'Platform console', p: 'Pending migrations, platform revenue and compute budgets.', denied: 'This page is available to the platform wallet only.', connect: 'Connect wallet', migrations: 'Pending migrations', noMigrations: 'No token is awaiting migration.', run: 'Execute migration', revenue: 'Claimable revenue', noRevenue: 'No revenue is available to claim.', curveFees: 'Curve fees', poolFees: 'Pool fees', gradFee: 'Graduation fee', total: 'Total', claimAll: 'Claim all', claiming: 'Claiming {a} of {b}', claimed: 'The revenue was claimed.', ledger: 'Compute budgets', ledgerCols: ['Model', 'Received', 'Machine time', 'Balance', 'Advanced by Paramis'], advance: 'Advanced by Paramis' },
    creator: { h: 'Creator dashboard', p: 'Models launched by the connected wallet.', connect: 'Connect wallet', cols: ['Model', 'Parameters', 'Market cap', 'Creator fees', 'Requests in 24h', ''], claim: 'Claim', claimed: 'The fees were claimed.', newVersion: 'Upload a new version', versionNote: 'A new version must have the same parameter count as the token supply.', versionBad: 'The parameter count of this file differs from the token supply.', empty: 'This wallet has launched no model.', launch: 'Launch a model' }, creatorMore: { loadError: 'The list could not be loaded.', claimError: 'The fees could not be claimed.', claimEmpty: 'No fees are available to claim.', versionH: 'New version in progress', versionPrepare: 'Prepare the version record', versionDone: 'The new version is recorded.', versionLeave: 'An upload is in progress. Leaving this page stops it.' },
    markets: { h: 'Markets', p: 'Solana tokens quoted in SOL.', sort: { volume: 'Volume', mcap: 'Market cap', gain: '24h change', new: 'Newest' }, cols: ['Token', 'Market cap', 'Price', '1h', '24h', '24h volume', 'Liquidity', 'Venue'], curve: 'Bonding curve', pair: 'PumpSwap', more: 'All {n} tokens', less: 'Top 12', empty: 'Market data is temporarily unavailable.' },
    settle: {
      h: 'Settled atomically', p: 'Execution and the new balance share one transaction. If either fails, both revert.',
      steps: [
        ['Proof', 'The browser proves ownership of an encrypted balance without identifying it. The proof is generated on the device.', '4.3 s'],
        ['Nullifier', 'The program verifies the proof and records a nullifier. A balance with a recorded nullifier cannot be spent again.', '104-bit'],
        ['Execution', 'The program trades in the token’s SOL pool. A result below the minimum reverts the transaction.', 'Atomic'],
        ['Commitment', 'The program measures the amount received and commits it as a new encrypted balance. The proof that covers it is at most 116 KB.', '116 KB'],
      ],
    },
    crypto: {
      h: 'No elliptic curves', p: 'Proofs, commitments and balance encryption depend on hash functions and symmetric ciphers. Ownership of a balance rests on a 256-bit random key that is independent of the wallet’s Ed25519 key.',
      rows: [['Proof system', 'STARK with FRI, transparent setup'], ['Hash functions', 'Keccak-256, Poseidon2'], ['Field', 'Goldilocks, cubic extension'], ['Balance encryption', 'AES-256-GCM'], ['Relayer receipts', 'ML-DSA-65'], ['Proven security', '104 bits']],
      more: 'Proof parameters and limits',
    },
    end: { h: 'Trade from an encrypted balance', go: 'Open the trading desk' },
    trade: {
      mcap: 'Market cap', price: 'Price', vol: '24h volume', liq: 'Liquidity', venue: 'Venue', age: 'Created', curve: 'Bonding curve', pair: 'PumpSwap', change: '{n} in 24h',
      recent: 'Recent trades', cols: ['Time', 'Side', 'SOL', 'Amount', 'Price', 'Trader'], selora: 'Paramis program', noTrades: 'No trades recorded in the last 24 hours.', loading: 'Reading trades from Solana', busyChart: 'Price history is temporarily unavailable.', busyTrades: 'Trade history is temporarily unavailable.',
      about: 'Token', ca: 'Mint address', pool: 'Liquidity pool', site: 'Website', x: 'X account', peers: 'Same-name tokens', peersV: '{n} on Solana', first: 'earliest', top: 'largest', none: 'Not provided', tax: 'Token tax', noChart: 'No price history is available for this token.', trig: 'Trigger', chart: 'Market cap chart', copy: 'Copy address', copied: 'Copied',
      missing: 'No market exists for this address.', back: 'View all markets',
    },
    ticket: {
      buy: 'Buy', sell: 'Sell', type: { market: 'Market', limit: 'Limit', stop: 'Stop' }, amount: 'Amount', avail: 'Available', trigger: 'Trigger market cap', expiry: 'Expiry', exp: { 3600: '1 hour', 86400: '24 hours', 604800: '7 days', 2592000: '30 days' },
      expected: 'Expected', min: 'Minimum received', impact: 'Price impact', fee: 'Protocol fee', relay: 'Relay and network', slip: 'Slippage limit', review: 'Review order', connect: 'Connect wallet', deposit: 'Deposit SOL', sentence: 'Enter an order as a sentence', max: 'Max',
      err: { amount: 'Enter an amount.', low: 'The amount exceeds the encrypted balance.', trigger: 'Enter a trigger market cap.', limitBuy: 'A buy limit requires a trigger below the current market cap.', limitSell: 'A sell limit requires a trigger above the current market cap.', stopBuy: 'A buy stop requires a trigger above the current market cap.', stopSell: 'A sell stop requires a trigger below the current market cap.' },
      drag: 'Drag the line on the chart to set the trigger.',
    },
    review: {
      h: 'Review order', settled: 'Order settled', placed: 'Order placed', order: 'Order', cond: 'Condition', at: 'Market', when: { lte: 'Market cap at or below {v}', gte: 'Market cap at or above {v}' }, expires: 'Expires in {v}', onchain: 'Recorded on Solana', offchain: 'Readable only by the owner', confirm: 'Confirm order', cancel: 'Cancel', close: 'Close', view: 'View transaction', orders: 'View orders', retry: 'Retry', merge: 'Combine balances',
      stage: { witness: 'Preparing the witness', prove: 'Generating the proof on this device', submit: 'Submitting to the relayer', settle: 'Settling on Solana', hold: 'Registering the order with the relayer' },
      chain: { buyer: 'Buyer', token: 'Token', paid: 'Amount paid', sold: 'Amount sold', nf: 'Nullifier' }, own: { wallet: 'Wallet', after: 'Balance after', link: 'Previous orders' },
      hold: 'The part of the balance that funds this order is reserved until the order settles or is cancelled.',
      note: 'The proof is bound to these terms. The relayer cannot change the token, the amount or the minimum received.',
    },
    wallet: { h: 'Connect wallet', p: 'The wallet signs model uploads and launch transactions and receives creator fees.', detected: 'Detected', install: 'Install', disconnect: 'Disconnect', copy: 'Copy address', open: 'View on Solscan', rejected: 'The wallet rejected the connection request.' },
    orders: {
      h: 'Orders', p: 'Open orders are held by the relayer with their proofs. The relayer can execute an order only at its stated terms.', open: 'Open', done: 'History', cols: ['Order', 'Condition', 'Distance', 'Expiry', ''], hist: ['Order', 'Received', 'Status', 'Time', 'Transaction'], cancel: 'Cancel order', cancelled: 'Cancelled', settled: 'Settled', expired: 'Expired', none: 'No open orders.', noneH: 'No settled orders.', connect: 'Connect a wallet to view orders. Solana holds no record of which orders belong to it.', now: 'now {v}',
      chainP: 'Solana records each settlement separately. No field connects one row to another.', chainCols: ['Transaction', 'Program', 'Trade', 'Nullifier', 'Time'],
    },
    balance: {
      h: 'Encrypted balance', total: 'Total value', deposit: 'Deposit', withdraw: 'Withdraw', cols: ['Asset', 'Amount', 'Value', '24h'], empty: 'No balance. A deposit creates the first encrypted balance.', connect: 'Connect a wallet to open its encrypted balance.', trade: 'Trade',
      phrase: 'Recovery phrase', phraseP: '24 words restore the full balance from Solana events on any device. Paramis stores no copy.', reveal: 'Reveal phrase', hide: 'Hide phrase', restore: 'Restore from phrase', copyP: 'Copy phrase', restoreP: 'Enter the 24 words in order.', restoreGo: 'Restore balance', restoreBad: 'The phrase is invalid. Check the word order and spelling.', restored: 'Balance restored.',
      act: 'Activity', actCols: ['Type', 'Amount', 'Visibility', 'Time'], kinds: { deposit: 'Deposit', withdraw: 'Withdrawal', buy: 'Buy', sell: 'Sell' }, vis: { public: 'Wallet recorded', private: 'Wallet not recorded' },
      chainH: 'What Solana stores', chainP: 'The program stores one commitment for each balance created by any user. A commitment reveals neither its owner nor its amount.', leaf: 'Leaf', commit: 'Commitment',
    },
    backup: { h: 'Back up the recovery phrase', p: 'These 24 words are the only means of restoring this balance on another device. Paramis stores no copy and cannot replace them.', next: 'Continue', h2: 'Confirm the recovery phrase', p2: 'Enter the words at the positions shown.', word: 'Word {n}', bad: 'One or more words do not match the phrase.', ok: 'Confirm' },
    move: {
      dep: 'Deposit SOL', wd: 'Withdraw', amount: 'Amount', wallet: 'Wallet balance', avail: 'Available', to: 'Recipient address', toPh: 'Solana address', asset: 'Asset', cap: 'Deposit limit per address', recv: 'Received', go: { dep: 'Deposit', wd: 'Withdraw' }, done: { dep: 'Deposit confirmed', wd: 'Withdrawal confirmed' }, warnDep: 'The deposit transaction records this wallet and this amount.', warnWd: 'The withdrawal records the recipient and the amount. An amount equal to a recent deposit can be matched to it.', suggest: 'Withdraw to an address with no prior link to the deposit wallet.',
      err: { cap: 'The amount exceeds the deposit limit of {v} SOL.', low: 'The amount exceeds the available balance.', to: 'Enter a valid Solana address.', amount: 'Enter an amount.', curve: 'This asset cannot be withdrawn at this time.' },
    },
    err: { REJECTED: 'The wallet rejected the request.', NETWORK: 'The wallet is not connected to Solana.', WALLET: 'The wallet account changed. Reconnect the wallet.', BUSY: 'Another operation is in progress on this account.', STORAGE: 'This browser does not allow encrypted local storage. The balance cannot be opened.', BACKUP: 'Back up the recovery phrase before the first deposit.', SYNC: 'The balance does not match the state on Solana and is hidden until synchronization completes.', BALANCE: 'The amount exceeds the encrypted balance.', MERGE: 'This amount spans more than two parts of the balance. The parts must be combined first.', QUOTE: 'No quote is available for this order.', PROOF: 'Proof generation failed on this device.', TIMEOUT: 'Solana has not confirmed the transaction. The balance updates after confirmation.', RPC_UNAVAILABLE: 'Solana did not respond. The order status is being checked.', RELAY_OFF: 'The relayer is offline. Withdrawals can be submitted from the wallet.', RELAY_LOW: 'The relayer cannot accept orders at this time.', GAS_HIGH: 'The network fee exceeds the relayer limit.', RATE_LIMIT: 'Too many requests. Submit the order again in one minute.', EXPIRED: 'The order expired before settlement.', MINIMUM: 'The result is below the minimum received. The order was not executed.', TRIGGER: 'The trigger condition is not met.', ALREADY_SPENT: 'This balance was spent by another order.', CAP: 'The deposit exceeds the current limit.', INVALID_AMOUNT: 'The amount is below the minimum deposit.', PAUSED: 'New deposits are paused. Orders and withdrawals are not affected.', LOCKED_TOKEN: 'This asset cannot be withdrawn at this time.', NOT_HELD: 'The order is no longer open.', AMOUNT: 'Enter a valid amount.', ADDRESS: 'Enter a valid Solana address.', CLOSED: 'Deposits and orders are closed.', OTHER: 'The transaction was not completed. The balance is unchanged.' },
    search: { ph: 'Token name, symbol or mint address', none: 'No token matches “{q}”.', top: 'Highest 24h volume' },
    foot: { p: 'A launchpad for models with sealed weights', contract: 'Paramis program', source: 'View on Solscan', ca: 'Mint address', nf: 'This page does not exist.', home: 'Return to the home page' },
    ago: { s: '{n}s', m: '{n}m', h: '{n}h', d: '{n}d' },
  },

}

// 自动迁移的状态和后台告警（2026-12-30 加）。合并进上面的文案表，键名不变。
const more41 = {
  "en": {
    "model": {
      "migrate": {
        "automatic": "Automatic migration in progress",
        "paused": "The bonding curve is complete. Trading resumes automatically once liquidity reaches the Meteora DAMM v2 pool."
      }
    },
    "admin": {
      "migration": {
        "automatic": "Automatic migrations",
        "payer": "Migration payer",
        "balance": "Available balance",
        "shortfall": "Migration payer balance is insufficient. Additional amount required",
        "poolShortfall": "Shortfall for this pool",
        "cost": "Transaction cost",
        "pending": "Pending",
        "sending": "Submitted",
        "retrying": "Automatic retry scheduled",
        "insufficient": "Paused for funding",
        "migrated": "Migrated to DAMM v2",
        "confirmed": "Confirmed",
        "failed": "Failed",
        "expired": "Expired",
        "DISABLED": "Automatic migration is disabled.",
        "PAYER_UNAVAILABLE": "The migration payer is unavailable.",
        "RPC_UNAVAILABLE": "Migration data is unavailable.",
        "SESSION_EXPIRED": "The admin session expired. Sign in again to refresh migration data."
      }
    }
  },

}
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === 'object' && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return a }
merge(copy, more41)
