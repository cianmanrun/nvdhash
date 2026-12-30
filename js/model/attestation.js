// 机器验证器只在整份证据通过后返回 peer，没有应用层度量结果。
export const verifiedVM = peer => peer?.platform === 'tdx-vm' && peer.gpu === 'nvidia'
export const vmChecks = ['nonce', 'chip', 'debug', 'key', 'boot', 'gpu', 'code']
  .map(key => ({ key, ok: key === 'code' ? null : true }))
