import { t, $, $$, esc, cfg } from '../ui.js'
import { A } from '../acct.js'
import { openWallet } from '../order.js'
import { fingerprint, compareRecord } from '../tensors.js'
import { inspect } from '../gguf.js'
import { describe, exportJSON } from '../service.js'
import { pick, machines, COST } from '../pad.js'
import { machineClass, metadata, checkFunding } from '../flow/core.js'
import { flowMore, openFlow, previewFlow, summary, watchPending } from '../flow/launch.js'
import { feeRows, fees } from '../fees.js'
import { count, bytes } from './home.js'

// 填到一半换页再回来，内容还在
const form = { name: '', symbol: '', about: '', hf: '', gh: '', x: '', site: '', buy: '', image: null }
const fields = Object.keys(form).filter(k => k !== 'image')
const plain = s => !/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(s)
const utf8 = new TextEncoder()
export function fieldError({ name, symbol, about }) {
  name = name.trim()
  if (!name || !plain(name) || /[\u034f\u180b-\u180d\ufe00-\ufe0f]/u.test(name)) return t('launch.err.name')
  if (utf8.encode(name).length > 32) return flowMore('nameLong')
  if (utf8.encode(symbol).length > 10) return flowMore('symbolLong')
  if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return t('launch.err.symbol')
  if (about.length > 2000 || [...about].length > 1000 || !plain(about.replace(/[\r\n\t]/g, ''))) return flowMore('about')
}
const LINKS = [['hf', 'huggingface', /^https:\/\/huggingface\.co\/[\w.-]+/], ['gh', 'github', /^https:\/\/github\.com\/[\w.-]+/], ['x', 'x', /^https:\/\/(x|twitter)\.com\/\w+/], ['site', '', /^https:\/\/[^\s.]+\.[^\s]+$/]]
export default async function () {
  const items = await machines(true), M = Array.isArray(items) ? items : [], L = 'launch.'
  const gpu = M.filter(m => machineClass(m) === 'gpu').length, mixed = gpu > 0 && gpu < M.length
  const selector = mixed ? `<fieldset class="machine-class" aria-describedby="machine-hint">
    <legend>${t(L + 'machine')}</legend><p class="hint" id="machine-hint">${t(L + 'machineHint')}</p>
    ${['cpu', 'gpu'].map(k => `<label><input type="radio" name="machineClass" value="${k}"${k === 'cpu' ? ' checked' : ''}>
      <span><b>${t(L + 'cls.' + k + '.t')}</b><small>${t(L + 'cls.' + k + '.d')}</small></span></label>`).join('')}
  </fieldset>` : ''
  const [main, ...others] = feeRows().filter(([key]) => !['prepay', 'cost'].includes(key))
  const inp = k => `<label class="fld"><span>${t(L + k)}</span><input name="${k}" placeholder="${t(L + 'ph.' + k)}" value="${esc(form[k])}"><small>${t(L + 'max.' + k)}</small></label>`
  const url = ([k, logo]) => `<label class="fld"><span>${logo ? `<img src="img/${logo === 'x' ? 'x' : 'brands/' + logo}.png" alt="">` : ''}${t(L + k)}</span><input name="${k}" type="url" maxlength="120" placeholder="${t(L + 'ph.' + k)}" value="${esc(form[k])}"></label>`
  const html = `<div class="create"><header><h1>${t(L + 'h')}</h1><p class="sub">${M.length ? t(L + 'p') : 'Choose a GGUF file to count its parameters and check its weights. Your model stays on this device.'}</p></header>
${cfg.walletMigration && M.length ? '<p class="service-note">At graduation, a volunteer must approve the pool migration and pay its network fees and account rent. Trading pauses until the migration settles.</p>' : ''}
<p class="service-note" data-service>Checking the launch network…</p>
<div class="import-row"><button type="button" class="ghost" data-import>Load launch file</button><input type="file" accept=".json" hidden data-json><span role="status" data-note></span></div>
<div data-pending aria-live="polite"></div>
<form autocomplete="off" novalidate><div class="ccol">
  <section class="card"><h2>${t(L + 's1')}</h2><p class="hint">${t('pad.local')}</p>
    <div class="dropz" data-drop><b data-dt></b><span>${t(L + 'fileHint')}</span><button type="button" class="ghost" data-pickf></button></div>
    ${selector}
    <dl class="kv" data-info></dl>
    <div class="tensor-check" data-tensors hidden>
      <span role="status" data-scan></span><progress max="1" value="0"></progress>
      <code data-root></code><button type="button" class="ghost" data-stop>Cancel</button>
      <button type="button" class="ghost" data-compare hidden>Compare a record</button>
      <input type="file" accept=".json" hidden data-record><p class="hint" role="status" data-match></p>
    </div><button type="button" hidden class="ghost" data-export>Export inspection</button><p class="err" data-e1 role="alert"></p><input type="file" accept=".gguf" hidden data-file></section>
  <section class="card"><h2>${t(L + 's2')}</h2><p class="hint">${t(L + 'fixed')}</p>
    <div class="two">${inp('name')}${inp('symbol')}</div>
    <div class="fld"><span>${t(L + 'image')}</span><button type="button" class="imgz" data-img><i class="im" data-im></i><span><b>${t(L + 'choose')}</b><small>${t(L + 'imageHint')}</small></span></button><input type="file" accept="image/png,image/jpeg,image/webp" hidden data-image></div>
    <label class="fld"><span>${t(L + 'about')}<em>${t(L + 'optional')}</em></span><textarea name="about" rows="3" placeholder="${t(L + 'aboutPh')}">${esc(form.about)}</textarea></label></section>
  <section class="card"><h2>${t(L + 's4')}</h2><p class="hint">${t(L + 'linksHint')}</p>
    <div class="two">${LINKS.slice(0, 2).map(url).join('')}</div><div class="two">${LINKS.slice(2).map(url).join('')}</div></section>
  <section class="card"><h2>${t(L + 's5')}</h2><p class="hint">${t(L + 'buyHint')}</p>
    <label class="fld"><span>${t(L + 'amount')}<em>${t(L + 'optional')}</em></span><div class="amt"><input name="buy" inputmode="decimal" placeholder="0.00" value="${esc(form.buy)}"><img src="img/sol.png" alt=""><b>SOL</b></div></label>
    <div class="chips">${[.1, .5, 1, 2].map((x) => `<button type="button" data-buy="${x}">${x} SOL</button>`).join('')}</div></section>
</div>
<aside class="card sum"><h2>${t(L + 'sum')}</h2>
  <div class="pvw"><i class="im" data-im></i><div><b data-sn></b><span data-ss></span></div></div>
  <dl class="kv"><div><dt>${t('pad.params')}</dt><dd data-sp></dd></div><div><dt>${t('pad.supply')}</dt><dd data-sp></dd></div>
    <div><dt>${t(L + 'decimals')}</dt><dd>6</dd></div><div><dt>${t(L + 'quote')}</dt><dd class="q"><img src="img/sol.png" alt="">SOL</dd></div>
    <div><dt>${t(L + 'online')}</dt><dd>${M.length} · <span title="${t('ask.hw.h')}">TDX <span data-proof role="status"></span></span></dd></div>
    ${gpu ? `<div><dt>${t(L + 'onlineGpu')}</dt><dd data-online-gpu>${gpu} · ${t(L + 'gpuName')}</dd></div>` : ''}
    <div><dt>${t(L + 's5')}</dt><dd data-sb></dd></div><div><dt>${t(L + 'cost')}</dt><dd data-cost>≈ ${COST} SOL</dd></div>
    ${fees.prepay?.days ? `<div><dt>${t(L + 'prepay')}</dt><dd data-prepay>—</dd></div>` : ''}
    <div><dt>${t(L + 'total')}</dt><dd data-total aria-live="polite">—</dd></div></dl>
  ${main ? `<details><summary>${esc(main[1])} · ${esc(main[2])}</summary><dl class="kv">${others.map(([, label, value]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></details>` : ''}
  ${gpu && !mixed ? `<p class="hint">${t(L + 'cls.gpu.d')}</p>` : ''}
  <p class="err" data-err role="alert"></p><button class="buy" data-go3></button><p class="hint" data-local role="status">${M.length ? t(L + 'risk') : 'Save your launch settings and artwork locally. No weights will be uploaded and no tokens will be minted.'}</p></aside>
</form></div>`

  function mount(r) {
    const f = $('form', r), F = f.elements, drop = $('[data-drop]', r), inp = $('[data-file]', r), e1 = $('[data-e1]', r), err = $('[data-err]', r), img = $('[data-image]', r)
    describe($('[data-service]', r), M)
    const save = $('[data-export]', r)
    save.onclick = () => {
      if (pick.info) exportJSON('paramis-inspection', { type: 'paramis.local-inspection.v1', ...pick.info, params: String(pick.info.params), supply: String(pick.info.params), launched: false })
    }
    const box = $('[data-tensors]', r), meter = $('progress', box), root = $('[data-root]', box)
    const cancel = $('[data-stop]', box), compare = $('[data-compare]', box), record = $('[data-record]', box)
    const scan = $('[data-scan]', box), match = $('[data-match]', box)
    let currentRead, expected
    function resetScan() {
      currentRead?.abort()
      box.hidden = cancel.hidden = compare.hidden = meter.hidden = true
      root.textContent = match.textContent = scan.textContent = ''
    }
    cancel.onclick = () => currentRead?.abort()
    compare.onclick = () => record.click()
    record.onchange = async () => {
      const selected = record.files[0], before = pick.info
      record.value = ''
      if (!selected || !before) return
      try {
        if (selected.size > 64 * 1024) throw Error()
        const result = await compareRecord(JSON.parse(await selected.text()),before)
        if (before === pick.info) match.textContent = result
      } catch {
        if (before === pick.info) match.textContent = 'No match. Check the weights, record format and signature.'
      }
    }
    const note = $('[data-note]', r), input = $('[data-json]', r)
    $('[data-import]', r).onclick = () => input.click()
    input.onchange = async () => {
      const x = input.files[0]
      input.value = ''
      if (!x) return
      try {
        if (x.size > 6 * 1024 * 1024) throw Error()
        const d = JSON.parse(await x.text())
        if (!['paramis.launch-file.v1','tensum.launch-file.v1'].includes(d.type) || d.launched !== false || !/^\d{1,16}$/.test(d.params) ||
            !['image/png','image/jpeg','image/webp'].includes(d.mime)) throw Error()
        const raw = Uint8Array.from(atob(d.image), c => c.charCodeAt(0))
        const image = new File([raw], 'artwork', { type:d.mime })
        if (!raw.length || raw.length > 4 << 20) throw Error()
        const loaded = { name:d.name, symbol:d.symbol, about:d.about, buy:d.initialBuySol, image }
        for (const [k] of LINKS) loaded[k] = d.links[k]
        if (fields.some(k => typeof loaded[k] !== 'string' || loaded[k].length > 2000) ||
            fieldError(loaded) || !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(loaded.buy)) throw Error()
        const bitmap = await createImageBitmap(image)
        bitmap.close()
        if (!r.isConnected) return
        if (d.commitment != null && !/^[a-f0-9]{64}$/.test(d.commitment)) throw Error()
        for (const k of fields) F[k].value = loaded[k]
        Object.assign(form, loaded)
        resetScan()
        expected = { params:d.params, commitment:d.commitment }
        pick.file = pick.info = null
        fileSeq++
        err.textContent = e1.textContent = ''
        note.textContent = 'Loaded. Select the GGUF file again to recalculate its supply. Expected parameters: ' + d.params
        show()
      } catch { note.textContent = 'Invalid launch file. Select a JSON file saved by Paramis.' }
    }
    const card = summary(r, M), pending = watchPending(r), submit = $('[data-go3]', r)
    // 提交时会重读名单，仍只允许使用填表时显示的类别。
    const selected = () => mixed ? F.machineClass.value : gpu ? 'gpu' : 'cpu'
    let url, active, fileSeq = 0, resuming = false, revision = 0
    const show = () => {
      revision++
      const { file, info } = pick, n = info ? count(info.params) : '—'
      $('[data-info]', r).innerHTML = info ? `<div><dt>${t('pad.file')}</dt><dd>${esc(file.name)}</dd></div><div><dt>${t(L + 'size')}</dt><dd>${bytes(file.size)}</dd></div><div><dt>${t('pad.params')}</dt><dd>${n}</dd></div><div><dt>${t('pad.supply')}</dt><dd>${n}</dd></div>` : ''
      drop.classList.toggle('has', !!info); $('[data-dt]', r).textContent = info ? file.name : t(L + 'drop'); $('[data-pickf]', r).textContent = t(info ? L + 'change' : 'pad.select')
      $$('[data-sp]', r).forEach((e) => e.textContent = n); $('[data-sn]', r).textContent = form.name.trim().slice(0, 32) || t(L + 'name'); $('[data-ss]', r).textContent = form.symbol ? '$' + form.symbol.slice(0, 10) : t(L + 'symbol'); $('[data-sb]', r).textContent = +form.buy > 0 ? (+form.buy) + ' SOL' : t(L + 'noBuy')
      if (url) URL.revokeObjectURL(url); url = form.image && URL.createObjectURL(form.image); $$('[data-im]', r).forEach((e) => e.style.backgroundImage = url ? `url(${url})` : '')
      submit.textContent = t(resuming ? 'flow.resume' : L + (cfg.draft || A.on ? 'go' : 'connect'))
      save.hidden = !info
      if (info?.commitment) {
        box.hidden = compare.hidden = false
        root.textContent = info.commitment
        scan.textContent = 'Weight commitment · calculated on this device'
      }
      if (!M.length) submit.textContent = 'Save launch file'
      card.update(info, form.buy.replace(/^\./, '0.'), file?.size)
    }
    const restore = async () => {
      if (!f.isConnected) return
      const owner = A.address, file = pick.file, cls = selected()
      resuming = false
      show()
      const saved = await card.resume(pick, cls)
      if (!saved || !f.isConnected || A.address !== owner || pick.file !== file || cls !== selected()) return
      resuming = true
      if (!form.image && fields.every(k => !form[k]) && saved.image instanceof Blob) {
        for (const k of fields) form[k] = F[k].value = String(saved[k] ?? '')
        form.image = saved.image
      }
      show()
    }
    const take = async (x) => {
      if (!x) return
      resetScan()
      currentRead = new AbortController()
      const {signal} = currentRead
      const seq = ++fileSeq
      resuming = false
      pick.file = pick.info = null
      e1.textContent = err.textContent = ''
      show()
      try {
        const info = await inspect(x)
        if (seq !== fileSeq) return
        if (expected && String(info.params)!==expected.params) throw Error('Wrong parameter count for this launch file.')
        if (BigInt(info.params)*1000000n > 18446744073709551615n) throw Error('Too many parameters for a six-decimal token.')
        box.hidden = meter.hidden = cancel.hidden = false
        meter.value = 0
        scan.textContent = 'Checking tensor data locally…'
        const digest = await fingerprint(x,{signal, progress: fraction => {
          meter.value = fraction
          scan.textContent = 'Reading weights locally · ' + Math.floor(fraction*100) + '%'
        }})
        if (seq !== fileSeq) return
        if (digest.params!==String(info.params)) throw Error('The parameter count changed while reading the model.')
        if (expected?.commitment && expected.commitment!==digest.commitment) throw Error('The model weights differ from the saved launch file.')
        info.commitment = digest.commitment
        if (expected) note.textContent = expected.commitment ? 'Model weights match the saved launch file.' : 'Parameter count matches. This older file has no weight commitment.'
        expected = null
        cancel.hidden = meter.hidden = true
        Object.assign(pick, { file: x, info })
        await restore()
      } catch (e) {
        if (seq !== fileSeq) return
        resetScan()
        e1.textContent = e.name==='AbortError' ? 'Inspection cancelled. Select a file to retry.' : e.code==='FORMAT' ? t('pad.err.FORMAT') : e.message
        if (expected) note.textContent = 'Choose the matching model or reload this page to start a new launch.'
      }
    }
    $('[data-pickf]', r).onclick = () => inp.click(); inp.onchange = () => { take(inp.files[0]); inp.value = '' }
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }; drop.ondragleave = () => drop.classList.remove('over'); drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]) }
    $('[data-img]', r).onclick = () => img.click()
    img.onchange = () => {
      const x = img.files[0]
      img.value = ''
      if (!x) return
      const bad = x.size > 4 << 20 ? 'big' : !/^image\/(png|jpeg|webp)$/.test(x.type) ? 'image' : ''
      form.image = bad ? null : x
      err.textContent = bad ? t(L + 'err.' + bad) : ''
      show()
    }
    f.oninput = e => {
      if (e?.target.name === 'machineClass') { err.textContent = ''; restore(); return }
      // 非 ASCII 输入保留给字段校验，避免粘贴时悄悄变成另一个 ticker。
      F.symbol.value = F.symbol.value.replace(/[a-z]/g, c => c.toUpperCase())
      F.buy.value = F.buy.value.replace(/[^\d.]/g, '')
      for (const k of fields) form[k] = F[k].value
      err.textContent = ''
      show()
    }
    $('.chips', r).onclick = (e) => { const b = e.target.closest('[data-buy]'); if (b) { F.buy.value = form.buy = b.dataset.buy; show() } }
    f.onsubmit = async (e) => {
      e.preventDefault()
      if (submit.disabled) return
      if (!pick.info) return err.textContent = t('launch.err.file')
      const invalid = fieldError(form)
      if (invalid) return err.textContent = invalid
      const link = LINKS.find(([k, , re]) => {
        const s = form[k].trim()
        if (!s) return false
        if (!plain(s) || !re.test(s) || /\s|\\/.test(s) || !URL.canParse(s)) return true
        const u = new URL(s)
        return u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')
      })
      const buy = form.buy.replace(/^\./, '0.')
      const bad = !form.image ? 'image' : link ? link[0] :
        buy && !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(buy) ? 'buy' : ''
      if (bad) return err.textContent = t(L + 'err.' + bad)
      if (Number(buy) >= 85) return err.textContent = 'The initial purchase must be below 85 SOL.'
      if (!M.length) {
        const current = revision, params = String(pick.info.params), mime = form.image.type
        submit.disabled = true
        try {
          const bitmap = await createImageBitmap(form.image)
          bitmap.close()
          const details = await metadata({ ...form, buy })
          if (revision !== current || !r.isConnected) return
          exportJSON('paramis-launch', {type:'paramis.launch-file.v1', launched:false, ...details, mime, params, commitment:pick.info.commitment})
          note.textContent = 'Saved artwork and settings. No weights, transaction or wallet details included.'
          $('[data-local]', r).textContent = 'Launch file saved. No tokens were minted.'
        } catch { err.textContent = 'Unable to read the artwork. Choose another image.' }
        finally { submit.disabled = false }
        return
      }
      if (!cfg.draft && $('[data-proof]', r).dataset.proof !== 'ok')
        return err.textContent = 'Hardware verification must finish successfully before you can launch. Reload to retry.'
      if (!cfg.draft && !A.on) return openWallet(() => { if (f.isConnected && A.on) f.requestSubmit() })
      if (!cfg.draft && fees.prepay && cfg.platform && A.address === cfg.platform)
        return err.textContent = 'Prepayment requires a creator wallet distinct from the platform wallet.'
      err.textContent = ''
      const id = revision
      let quote
      if (!cfg.draft && M.length) {
        submit.disabled = true
        const owner = A.address, current = () => id === revision && f.isConnected && A.on && owner === A.address
        const sol = amount => (amount / 1000000000n) + '.' + String(amount % 1000000000n).padStart(9,'0')
        const checking = 'Checking launch fees and wallet balance…'
        try {
          err.textContent = checking
          quote = await card.price()
          if (!current()) return
          if (!quote) return err.textContent = t('model.err.quote')
          await checkFunding(owner, quote.required, { timeout: 12000 })
        } catch (error) {
          if (!current()) return
          return err.textContent = error.code === 'balance'
            ? 'This launch requires ' + sol(error.required) + ' SOL. Wallet balance is ' + sol(error.available) + ' SOL. No upload started.'
            : 'Could not verify your SOL balance. No upload started. Please retry.'
        } finally {
          submit.disabled = false
          if (err.textContent === checking) err.textContent = ''
        }
        if (!current()) return
      }
      active = openFlow({ ...pick, form: { ...form, buy }, machineClass: selected(), quote, onPrice: card.render,
        onIncomplete: () => pending.refresh(true), onClose: () => { restore(); pending.refresh() } })
    }
    document.addEventListener('account', restore)
    if(pick.file && !pick.info?.commitment) take(pick.file)
    else restore()
    active = previewFlow()
    return () => {
      fileSeq++; revision++
      resetScan()
      active?.()
      card.off()
      pending.off()
      document.removeEventListener('account', restore)
      if (url) URL.revokeObjectURL(url)
    }
  }
  return { html, mount, title: t('title.launch') }
}
