// 2026-12-30 实测：两个 Qwen（3.8 27B、3.6 35B）带工具的加密请求一律返回 400，不列。
// https://cloud-api.near.ai/v1/models 与 /model/list，只用实际可取 v4 临时密钥的精确 ID。
export const models = [
  ['z-ai/glm-5.3-flash', 'GLM 5.3 Flash', .08, .50, .012, 1048576, true],
  ['deepseek-ai/DeepSeek-V4.1-Flash-1214', 'DeepSeek V4.1 Flash 1214', .30, 1.20, .006, 1048576, true],
  ['moonshotai/kimi-k3.1-pro', 'Kimi K3.1 Pro', 2, 10, .20, 1048576, true]
].map(([id, name, input, output, cache, context, vision]) => ({ id, name, input, output, cache, context, vision, tools: true }))
