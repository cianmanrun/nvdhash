// SHA-256(DER SubjectPublicKeyInfo)，同一根公钥重签证书不影响固定值。
// https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer
// https://kdsintf.amd.com/vcek/v1/{Milan,Genoa,Turin}/cert_chain
export const roots = Object.freeze({
  Intel: 'a0af031289f5d5d4132f9186068a7fc13628633ba235777472e29b6b6c67a49e',
  Milan: '9f056bee44377e29308cb5ffa895bdfb62d18881fa6bed8d6f075b0204089cb9',
  Genoa: '429a69c9422aa258ee4d8db5fcda9c6470ef15f8cd5a9cebd6cbc7d90b863831',
  Turin: '4f125410563a2ab9a50356f9243f6fe0b6f73de98603f53f90339c70e9d7ad08',
})

// NEAR 2026-12-29 实测基线。更新部署时需重新核对；这些固定值只证明与基线相同。
const gateway = '20038376b145055508e1a8538a864857e8180f989ea8aac4954d432c494872aa48e6946b381fe6bb28d8b9e703ed65d3'
const manager = 'e107136c99ae1745ab299e9462927890b7b1c984d5ef53fa5830584ad4246db663fdf96563b913e9e2471906b26f7aae'
const alternate = 'df4d77c857de652bd0fafa343a2026b51071ee03773d076d283abf1a7d36ff91ffa279ee4a617ac664f7e2a2c8d5891b'
const turin = '88eb78db63abd0a11b69563da09dd4e9088a73a4c80a6661aae04061c9e7d57f88723640bc6246583c80859f1ff5778e'
const shared = ['696db829bee32cb4d8af4625edfefe2c37a880932a848849888997eb12a5f994', manager]
const deployments = new Map([
  [null, [['efe336dd37af641ca30fadf454560db472f7a9befa3c069d04bcd57f406f74e3', gateway]]],
  ['z-ai/glm-5.3-flash', [shared, ['d7871cce53c04f1ceae14ec277e2c33b83d275ce0ee8158bac3362113d67f19b', manager],
    ['13c4fa81a54fa5744f004aa82ee8ce299deb45f0fdc25dac138db2f741930905', manager]]],
  ['Qwen/Qwen3.8-27B', [shared, ['32e60a8437f1b78d3e1624020dabe28282308e6bdcdc2b4f60da681357db10fc', alternate]]],
  ['Qwen/Qwen3.6-35B-A3B-FP8', [shared]],
  ['deepseek-ai/DeepSeek-V4.1-Flash-1214', [['bb15e303803c9c6b075b26ae49527acd86993d3683d8e71ae58378c13eeb7ec9', turin]]],
  ['moonshotai/kimi-k3.1-pro', [['64d4fba448bf8e93121e49790c04d8644a786567df4758b3926225a8b02cbeca', turin]]],
])
export const known = (model, compose, launch) => !!deployments.get(model)?.some(([c, m]) => c === compose && m === launch)
