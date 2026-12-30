const utf = new TextEncoder(), decoder = new TextDecoder()

// 只把不可导出的密钥和密文交给 IndexedDB。键名也不记录钱包地址。
export async function vaultId(chain, program, address) {
  const digest = await crypto.subtle.digest('SHA-256', utf.encode([chain, program, address].join('/')))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function record(id, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('selora.sol.pool', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('vault')
    req.onerror = req.onblocked = () => reject(Error())
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction('vault', value ? 'readwrite' : 'readonly', { durability: 'strict' })
        const store = tx.objectStore('vault'), op = value ? store.put(value, id) : store.get(id)
        tx.onabort = tx.onerror = () => reject(Error())
        tx.oncomplete = () => resolve(op.result)
      } catch (e) { reject(e) } finally { db.close() }
    }
  })
}
export async function readVault(id) {
  const saved = await record(id)
  if (!saved) return null
  const { key, iv, box } = saved
  const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf.encode(id) }, key, box)
  return { key, data: JSON.parse(decoder.decode(buf)) }
}
export async function writeVault(id, vault) {
  const key = vault.key ??= await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = utf.encode(JSON.stringify(vault.data, (_, n) => typeof n === 'bigint' ? String(n) : n))
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf.encode(id) }, key, data)
  await record(id, { key, iv, box })
}
