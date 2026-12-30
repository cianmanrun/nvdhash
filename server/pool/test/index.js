// Node 24 在 Windows 上将命令行中的目录按单个入口解析。
import { readdirSync } from 'node:fs'
for (const file of readdirSync(import.meta.dirname).filter(f=>f.endsWith('.test.mjs')).sort())
  await import('./'+file)
