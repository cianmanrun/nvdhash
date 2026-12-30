import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { serve } from '../local/http.mjs'
import { journey } from '../local/journey.mjs'

test('Wallet Standard and WASM over HTTP against the local program substitute', { timeout: 110000 }, async t => {
  const app = await serve(41180)
  t.after(app.stop)
  const result = await journey(app.origin)
  t.diagnostic(JSON.stringify({ ...result, ...app.report() }))
})
