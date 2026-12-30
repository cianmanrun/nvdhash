import assert from 'node:assert/strict'
import test from 'node:test'
import { validMint } from '../app/js/ca.js'

test('a mint is a base58 encoded 32-byte Solana public key', () => {
  assert.equal(validMint('So11111111111111111111111111111111111111112'),true)
  assert.equal(validMint('1'.repeat(32)),true)
  for (const value of [null, 1, undefined, '', 'TBA', 'pump', '0'.repeat(44), '1'.repeat(33), 'z'.repeat(44)]) {
    assert.equal(validMint(value),false)
  }
})
