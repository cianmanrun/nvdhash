// Node only reads a local GGUF. Run the same file as a DevTools Snippet on the reviewed site.
;(async () => {
  const check = (ok, label) => { if (!ok) throw Error(label) }
  const local = typeof window === 'undefined'
  const { BLOCK, hex, sha, verifyCard, unbase58, authentic, utf8 } = await import(local ? '../client/wire.js' : '/vendor/machine/wire.js')
  async function fileDigest(file, counter) {
    const hashes = new Uint8Array(Math.ceil(file.size / BLOCK) * 32)
    for (let start = 0; start < file.size; start += BLOCK) {
      const chunk = new Uint8Array(await file.slice(start, start + BLOCK).arrayBuffer())
      counter?.push(chunk)
      hashes.set(await sha(chunk), start / BLOCK * 32)
    }
    return hex(await sha(hashes))
  }
  if (local) {
    check(process.argv.length === 3, 'Usage: node tools/first-model.mjs <model.gguf>')
    const { openAsBlob } = await import('node:fs')
    const { createCounter } = await import('../gguf.mjs')
    const file = await openAsBlob(process.argv[2]), counter = createCounter(file.size)
    const digest = await fileDigest(file, counter), { params, commitment } = counter.finish()
    console.log(JSON.stringify({ size: file.size, params, commitment, digest }))
    return
  }

  const rehearsal = location.origin === 'http://127.0.0.1:41249' && location.pathname === '/cpu'
  check(window === window.top && window.isSecureContext && (rehearsal || window.SELORA?.draft === false), 'Production client required.')
  const read = async url => {
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error' })
    check(r.ok, 'Read failed: ' + r.status)
    return r.json()
  }
  const pins = JSON.parse(prompt('独立审核的单台机器 JSON 数组'))
  check(Array.isArray(pins) && pins.length === 1, 'One release required.')
  const [pin] = pins
  const expected = JSON.parse(prompt('本机 first-model.mjs 输出的模型 JSON'))
  const owner = prompt('原始创作者钱包的公开地址')
  const { address, publicKey: machine, appId, bootHash, composeHash } = pin
  const { commitment, params, digest, size } = expected
  const hash = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
  check(!pin.mint && !pin.simulator && !pin.simulatorRoot && (rehearsal ? !('gpu' in pin) : pin.gpu === 'nvidia') &&
    new URL(address).origin === address && address.startsWith('https://') &&
    /^[0-9a-f]{40}$/.test(appId) && hash(bootHash) && hash(composeHash) && unbase58(machine), 'Invalid release.')
  check(unbase58(owner) && hash(commitment) && hash(digest) && Number.isSafeInteger(size) &&
    size > 0 && typeof params === 'string' && /^[1-9]\d*$/.test(params), 'Invalid input.')
  const { items } = await read('/api/machines')
  const row = items.find(m => m.address === address && m.publicKey === machine)
  check(row && !row.mint && !row.simulator && row.appId === appId && row.composeHash === composeHash &&
    row.bootHash === bootHash && (!row.gpu || row.gpu === pin.gpu), 'Machine registry mismatch.')
  const policy = { appId, composeHash, bootHash, publicKey:machine, gpu:pin.gpu }
  const { attest } = await import('/vendor/machine/verify.js')
  const peer = await attest(address, policy)
  check(peer.machine === machine && peer.gpu === pin.gpu, 'Unexpected signing key or GPU.')
  console.log('ATTEST OK', peer.machine, peer.box)
  const url = address + '/card/' + commitment
  async function pick(extension, label, link) {
    const picker = document.createElement('input'), dialog = document.createElement('dialog')
    picker.type = 'file'
    picker.accept = extension
    if (link) dialog.append(link, document.createElement('br'))
    const file = await new Promise(resolve => {
      picker.onchange = () => resolve(picker.files[0])
      picker.oncancel = () => resolve()
      dialog.oncancel = () => resolve()
      dialog.append(label, picker)
      document.body.append(dialog)
      dialog.showModal()
    })
    dialog.remove()
    check(file, 'File selection canceled.')
    return file
  }
  async function validate(record) {
    const { id, signature, accepted } = record
    const card = await verifyCard(record, machine)
    check(hash(id) && card.owner === owner && card.commitment === commitment && card.params === params &&
      await authentic(machine, utf8('selora/accepted/v1/' + id + '/' + digest + '/' + signature), accepted),
    'Recovery record mismatch.')
    return { id, card, signature, accepted }
  }
  let uploaded
  if (confirm('上传并封存该模型？点取消仅检查已有出生证。')) {
    const { activeWallet, draftWallet } = rehearsal ? await import('/wallet.mjs') : await import('/js/acct.js')
    const { signMessage } = rehearsal ? await import('/wallet.mjs') : await import('/js/wallet-tx.js')
    if (rehearsal) await (await import('/wallet.mjs')).connect(owner)
    const { preflight, upload } = await import('/vendor/machine/upload.js')
    check(!draftWallet && activeWallet()?.account?.address === owner, 'Unexpected wallet.')
    const mode = prompt('首次上传输入 NEW，空盘恢复原卡输入 RESTORE')
    check(mode === 'NEW' || mode === 'RESTORE', 'Upload canceled.')
    let recovery, saved
    if (mode === 'RESTORE') {
      const old = await pick('.json', '选择原始恢复记录')
      check(old.size <= 4096, 'Invalid recovery record.')
      recovery = await validate(JSON.parse(await old.text()))
    }
    const file = await pick('.gguf', '选择已核对的 GGUF')
    check(file?.size === size, 'Unexpected file size.')
    const meta = await preflight(address, file)
    check(meta.fits && meta.params === params && await fileDigest(file) === digest, 'Model mismatch or insufficient capacity.')
    uploaded = await upload(address, file, {
      policy, owner, previous: '', recovery,
      signMessage: bytes => {
        const [header, json, tail] = new TextDecoder().decode(bytes).split('\n'), m = JSON.parse(json)
        check(header === 'Selora model upload v1' && tail === undefined && m.machine === machine &&
          m.owner === owner && m.previous === '' && m.params === params && m.size === size &&
          activeWallet()?.account?.address === owner, 'Unexpected signing request.')
        return signMessage(bytes)
      },
      onSession: s => check(s.box === peer.box && s.manifest.machine === machine, 'Upload key changed.'),
      onRecovery: async record => {
        const json = JSON.stringify(await validate(record))
        const link = document.createElement('a')
        link.download = 'selora-' + commitment + '-' + record.id + '.json'
        link.textContent = '下载本次恢复记录（请保存至私有目录）'
        link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
        try {
          const copy = await pick('.json', '选择刚保存的文件复核', link)
          check(copy.size === json.length && await copy.text() === json, 'Backup confirmation failed.')
          saved = true
        } finally { URL.revokeObjectURL(link.href) }
      }
    })
    check(saved && uploaded.card.commitment === commitment && (!recovery ||
      uploaded.restored && uploaded.signature === recovery.signature), 'Backup or recovery not confirmed.')
    console.log(recovery ? 'RECOVERY OK' : 'BACKUP OK')
  }
  const signed = await read(url)
  const card = await verifyCard(signed, machine)
  check(card.owner === owner && card.commitment === commitment && card.params === params &&
    (!uploaded || signed.signature === uploaded.signature), 'Unexpected certificate.')
  console.log('CARD OK', JSON.stringify(signed))
  if (!confirm('发送两次短推理请求并验证回执？')) return
  const { chat } = await import('/vendor/machine/chat.js')
  const { verifyReceipt } = await import('/vendor/machine/receipt.js')
  for (const stream of [false, true]) {
    const start = Math.floor(Date.now() / 1000)
    const messages = [{ role: 'user', content: 'Reply with OK. Test ' + crypto.randomUUID() }]
    const body = { model: commitment, messages, max_tokens: 32, stream }
    const { text, receipt } = await chat(address, body, { machine, commitment })
    check(text.trim() && receipt.at >= start - 60 && receipt.at <= Date.now() / 1000 + 60 &&
      await verifyReceipt(receipt, { machine, commitment, body, text }), 'Unexpected receipt.')
    console.log(stream ? 'SSE OK' : 'JSON OK', JSON.stringify(receipt))
  }
})().catch(err => {
  if (typeof window === 'undefined') process.exitCode = 1
  console.error('STOP', err.code || err.message)
})
