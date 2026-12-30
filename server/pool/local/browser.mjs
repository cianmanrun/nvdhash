import { chromium } from 'file:///G:/Build/BJF%20DEV%E5%8A%A9%E6%89%8B/node_modules/playwright-core/index.mjs'
import { serve } from './http.mjs'

const app = await serve(41181)
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  let workers = 0, blocked = 0
  page.on('worker', () => workers++)
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === app.origin) return route.continue()
    blocked++
    return route.abort()
  })
  await page.goto(app.origin)
  const result = await page.evaluate(async () => {
    const { journey } = await import('/server/pool/local/journey.mjs')
    return journey(location.origin)
  })
  if (blocked || workers < 1) throw Error('BROWSER')
  console.log(JSON.stringify({ ...result, ...app.report(), workers, blocked }))
} finally {
  await browser?.close()
  await app.stop()
}
