import { $, link } from '../ui.js'
import { service, exportJSON } from '../service.js'

const publicKey='MCowBQYDK2VwAyEASK4AgMCXLSe96v/RfFgXAcx/xovw6SJqurdOsdaMeN0='
const model='Qwen2.5-0.5B-Instruct'
const hash='74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
const decode=s=>Uint8Array.from(atob(s), c=>c.charCodeAt(0))
const encoder=new TextEncoder()
export async function verifyReply(receipt, expected) {
  const {payload,signature}=receipt
  if(typeof payload!=='string'||typeof signature!=='string'||signature.length!==88||payload.length>16384) throw Error()
  const key=await crypto.subtle.importKey('spki',decode(publicKey),'Ed25519',false,['verify'])
  if(!await crypto.subtle.verify('Ed25519',key,decode(signature),encoder.encode(payload))) throw Error()
  const data=JSON.parse(payload)
  if(!['paramis.hosted-reply.v1','tensum.hosted-reply.v1'].includes(data.schema)||data.model!==model||data.sha256!==hash||!data.answer||
    expected && (expected.prompt!==data.prompt||expected.nonce!==data.nonce)) throw Error()
  return data
}
export default function lab(){
  const html=`<section class="lab">
    <header><p class="eyebrow">Paramis / Inference</p><h1>AI Lab</h1>
    <p>Ask Qwen a question. Check the server’s signature in your browser and keep the signed reply.</p></header>
    <div class="lab-layout"><div>
      <form><label for="prompt">Your question</label>
      <textarea id="prompt" required maxlength="1200" rows="5" placeholder="What is a parameter in a language model?"></textarea>
      <div class="lab-row"><button class="buy" disabled>Ask Qwen</button><span data-size>0 / 1,200 bytes</span></div>
      <small>Free, no wallet needed. Your question goes to the server. Leave out personal data and keys.</small></form>
      <p role="status" data-result></p>
      <article hidden><h3 data-question></h3><p data-answer></p><small data-time></small>
      <button class="ghost" data-save>Download signed reply</button></article>
      <div class="lab-check"><h3>Verify a saved reply</h3><p>The file stays on this device. A valid signature authenticates the text and model identifier supplied by the server.</p>
      <input type="file" accept=".json" hidden><button class="ghost" data-load>Choose receipt</button></div>
    </div><aside><h3>Runtime</h3><dl>
      <dt>Model</dt><dd>${model}</dd><dt>Server</dt><dd data-status>Checking…</dd>
      <dt>Solana · finalized slot</dt><dd data-slot>Checking…</dd>
      <dt>Model file · SHA-256</dt><dd>${hash}</dd>
      <dt>Reply key · Ed25519 / SPKI</dt><dd>${publicKey}</dd>
      </dl><p>This public model runs on a standard CPU. The signature does not prove hardware isolation or answer accuracy. No token is minted here.</p>
      ${link('/launch','Inspect a GGUF file','tx')}</aside></div>
    </section>`
  function mount(root) {
    const el=s=>$(s,root), form=el('form'), btn=el('form button'), file=el('input[type=file]'), input=el('textarea')
    const result=el('[data-result]'), article=el('article'), ac=new AbortController()
    let ready=false, busy=false, receipt
    function update(){
      const n=encoder.encode(input.value).length
      el('[data-size]').textContent=n.toLocaleString('en-US')+' / 1,200 bytes'
      btn.disabled=!ready||busy||!input.value.trim()||n>1200
      btn.textContent=busy?'Running…':'Ask Qwen'
      el('[data-load]').disabled=busy
    }
    async function check(){
      let status
      try{status=await (await service('status')).json()}catch{}
      ready=status?.ready && status.sha256===hash && status.publicKey===publicKey && status.model===model
      el('[data-status]').textContent=ready?'Online · CPU':'Unavailable · retrying'
      el('[data-slot]').textContent=status?.slot?.toLocaleString('en-US')||'Unavailable'
      update()
    }
    function show(data, value){
      receipt=value
      el('[data-question]').textContent=data.prompt
      el('[data-answer]').textContent=data.answer
      el('[data-time]').textContent=data.created+' · '+data.id
      article.hidden=false
      result.textContent='Signature verified · Ed25519'
    }
    input.oninput=update
    form.onsubmit=async e=>{
      e.preventDefault()
      if(btn.disabled)return
      busy=true;update();article.hidden=true
      result.textContent='Generating a reply and checking its signature…'
      let message='Could not verify the reply. Please retry.'
      try{
        const body={prompt:input.value,nonce:crypto.randomUUID()}
        const r=await service('ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.any([ac.signal,AbortSignal.timeout(85000)])})
        if(!r.ok){message=r.status===429?'Server busy. Wait a moment and retry.':'Inference unavailable. Please retry.';throw Error()}
        const data=await r.json()
        show(await verifyReply(data,body),data)
      }catch{result.textContent=message}finally{busy=false;update()}
    }
    el('[data-save]').onclick=()=>exportJSON('paramis-reply',receipt)
    el('[data-load]').onclick=()=>file.click()
    file.onchange=async()=>{
      const f=file.files[0];file.value=''
      if(!f||busy)return
      busy=true;update();article.hidden=true
      try{
        if(f.size>32768)throw Error()
        const saved=JSON.parse(await f.text())
        const data=await verifyReply(saved)
        show(data,{payload:saved.payload,signature:saved.signature})
      }catch{result.textContent='Verification failed. This file is invalid, altered or signed by another key.'}
      finally{busy=false;update()}
    }
    check()
    const timer=setInterval(()=>{ if(!document.hidden)check() },20000)
    return ()=>{clearInterval(timer);ac.abort()}
  }
  return {html,mount,title:'AI Lab · Paramis'}
}
