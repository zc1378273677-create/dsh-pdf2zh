import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine } from './engine.js'
import { executable, windows } from './runtime.js'
import { Library } from './library.js'
import { Studio } from './studio.js'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pdf2zh-engine-'))
  const library = new Library(join(dir, 'data'))
  const engine = new Engine(library.root, join(dir, 'node_modules/dsh-pdf2zh'))
  const studio = new Studio({ library, engine })
  const path = process.env.PATH
  // Only the test interpreters can be found. Never download anything in tests.
  process.env.PATH = dir
  t.after(async () => {
    process.env.PATH = path
    await studio.close()
    await rm(dir, { recursive: true, force: true })
  })
  const stub = (name, body) => writeFile(join(dir, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o700 })
  const call = (action, args) => studio.run({ action, ...args })
  return { dir, engine, stub, call }
}

test('only an existing patched source checkout may supply the parent venv', async t => {
  const { dir, engine, call } = await fixture(t)
  await mkdir(dirname(executable(dir, 'python')), { recursive: true })
  await writeFile(executable(dir, 'python'), '')
  const source = () => new Engine(join(dir, 'data'), join(dir, 'integrations/dsh'))
  assert.equal(source().installed, false)
  await mkdir(join(dir, 'pdf2zh_next/translator/translator_impl'), { recursive: true })
  await writeFile(join(dir, 'pdf2zh_next/translator/translator_impl/dsh.py'), '')
  const dev = source()
  assert.equal(dev.root, dir)
  assert(dev.installed)
  dev.install()
  assert.equal(dev.stage, null)
  assert.equal(engine.installed, false)
  assert.equal((await call('status')).engine.ready, false)
  await assert.rejects(call('start'), /missing/)
  await assert.rejects(call('enqueue'), /missing/)
  assert.deepEqual((await call('status')).jobs, [])
  assert.equal(engine.pending, undefined)
})

test('setup requires an explicit request, retries safely and ignores client paths', { skip: windows }, async t => {
  const { dir, engine, call, stub } = await fixture(t)
  await call('install')
  await engine.pending
  assert.equal(engine.status.error, 'python')
  await stub('python3.12', 'exit 78')
  await stub('python3.11', `
    /bin/mkdir -p "$3/.venv/bin"
    echo packages
    echo 'private diagnostics'
    : > "$3/.venv/bin/python"
    : > "$3/.venv/bin/pdf2zh_next"
    exit 1`)
  await call('install', { root: dir, python: '/ignored' })
  await engine.pending
  assert.deepEqual(engine.status, { ready: false, stage: null, error: 'packages' })
  await stub('python3.11', `
    [ "$1" = '-I' ] && [ -f "$2" ] || exit 1
    echo verify
    echo run >> "$3/count"
    : > "$3/.ready"`)
  await call('install')
  const first = engine.pending
  await call('install')
  assert.equal(first, engine.pending)
  await first
  await call('install')
  assert.equal(await readFile(join(engine.root, 'count'), 'utf8'), 'run\n')
  const result = await call('status')
  assert.deepEqual(result.engine, { ready: true, stage: null, error: null })
  assert.equal(result.status, 'stopped')
})

test('setup keeps the library responsive and can be cancelled without starting a worker', { skip: windows }, async t => {
  const { call, engine, stub } = await fixture(t)
  await stub('python3.12', 'echo packages\nexec /bin/sleep 30')
  await call('install')
  for (let i = 0; i < 100 && engine.stage !== 'packages'; i++) await wait(10)
  const status = await call('status')
  assert.equal(status.engine.stage, 'packages')
  assert.deepEqual(status.docs, [])
  await call('cancelInstall')
  assert.deepEqual(engine.status, { ready: false, stage: null, error: null })
  assert.equal(engine.child, null)
})

test('only a complete, marked venv counts as installed on this host', async t => {
  const { engine } = await fixture(t)
  await mkdir(dirname(executable(engine.root, 'python')), { recursive: true })
  await writeFile(executable(engine.root, 'python'), '')
  await writeFile(executable(engine.root, 'pdf2zh_next'), '')
  assert(!engine.installed)
  await writeFile(join(engine.root, '.ready'), '')
  assert(engine.installed)
})

test('a previous compatible Linux environment is reused only on Linux', async t => {
  const { dir, engine } = await fixture(t)
  const pin = JSON.parse(await readFile(new URL('./engine/upstream.json', import.meta.url)))
  const data = join(dir, 'data')
  const prior = join(data, `engine-${pin.version}-${pin.compatibleLinuxRevision ?? 0}`)
  await mkdir(join(prior, '.venv/bin'), { recursive: true })
  for (const file of ['.venv/bin/python', '.venv/bin/pdf2zh_next', '.ready']) await writeFile(join(prior, file), '')
  assert.equal(new Engine(data).root, !windows && pin.compatibleLinuxRevision ? prior : engine.root)
})
