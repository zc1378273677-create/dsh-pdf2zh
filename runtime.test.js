import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { stopTree, windows } from './runtime.js'

test('cancelling a managed process also closes its grandchild pipe', { timeout: 10000 }, async () => {
  // The parent exits on termination, but the stdout pipe remains open for as
  // long as its child lives. Bound both lifetimes even if cancellation fails.
  const parent = spawn(process.execPath, ['-e', `
    require('node:child_process').spawn(process.execPath, ['-e',
      "console.log('ready'); setTimeout(() => {}, 15000)"], { stdio: 'inherit' })
  `], { detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const done = once(parent, 'close')
  const [ready] = await once(parent.stdout, 'data')
  assert.equal(ready.toString().trim(), 'ready')
  await stopTree(parent)
  await done
  await stopTree(parent)
})
