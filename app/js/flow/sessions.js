// 续传密钥不可导出。IndexedDB 原样克隆 CryptoKey，不保存文件、钱包密钥或明文分块。
let opened
function database() {
  return opened ||= new Promise((resolve, reject) => {
    const r = indexedDB.open('selora.uploads', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('sessions')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function request(method, ...args) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', method === 'get' ? 'readonly' : 'readwrite')
    const req = tx.objectStore('sessions')[method](...args)
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}
export const sessions = {
  get: key => request('get', key),
  set: (key, value) => request('put', value, key),
  delete: key => request('delete', key)
}
