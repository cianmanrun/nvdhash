import {verifyCard} from '../vendor/machine/wire.js'
export function fingerprint(file,{signal,progress=()=>{}}={}) {
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted()
    const worker=new Worker(new URL('./tensor-worker.js',import.meta.url),{type:'module'})
    function finish(cb,value) {
      worker.terminate()
      signal?.removeEventListener('abort',cancel)
      cb(value)
    }
    const cancel=()=>finish(reject,signal.reason)
    signal?.addEventListener('abort',cancel,{once:true})
    worker.onmessage=({data})=>{
      if(data.result) finish(resolve,data.result)
      else if(data.error) finish(reject,new Error(data.error))
      else progress(data.received/file.size)
    }
    worker.onerror=()=>finish(reject,new Error('File verification is unavailable in this browser.'))
    worker.postMessage(file)
  })
}
export async function compareRecord(record,info) {
  if(!info?.commitment) throw Error('Read the model file first.')
  const local=['paramis.local-inspection.v1','tensum.local-inspection.v1'].includes(record?.type)
  const {signature,...flat}=record
  const card=local?record:record.card||flat
  if(!local) await verifyCard({card,signature},card.machine)
  if(String(card.params)!==String(info.params)||card.commitment!==info.commitment) throw Error('The selected file does not match this record.')
  return local?'Matching local inspection. This is not a signed certificate.':
    'Matching weights and valid certificate signature. Verify the machine identity separately. Signer: '+card.machine
}
