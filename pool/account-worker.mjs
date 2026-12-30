import { scan } from './account-state.mjs'

onmessage = async ({ data: { url, method, args } }) => {
  try {
    const client = await import(url)
    const result = method === 'scan' ? await scan(client, args) : await client[method](args, stage => postMessage({ stage }))
    postMessage({ result })
  } catch { postMessage({ error: true }) }
}
