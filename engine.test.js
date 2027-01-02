import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine, interpreterCandidates } from './engine.js'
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
  const runtime = { DSH_HOME: process.env.DSH_HOME, DSH_PRIMARY_RUNTIME: process.env.DSH_PRIMARY_RUNTIME }
  process.env.DSH_HOME = dir
  process.env.DSH_PRIMARY_RUNTIME = dir
  process.env.PATH = dir
  t.after(async () => {
    for (const [name, value] of Object.entries(runtime)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    process.env.PATH = path
    await studio.close()
    await rm(dir, { recursive: true, force: true })
  })
  const stub = (name, body) => writeFile(join(dir, name), '#!/bin/sh\nset -eu\n' + body, { mode: 0o700 })
  const call = (action, args) => studio.run({ action, ...args })
  return { dir, engine, stub, call, studio }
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
  await stub('python3.12', 'echo bundle\nexit 1')
  await call('install')
  await engine.pending
  assert.equal(engine.status.error, 'bundle')
  await stub('python3.12', 'exit 78')
  await stub('python3.11', `
    /bin/mkdir -p "$3/.venv/bin"
    echo packages
    echo '{"phase":"download","name":"pdf2zh_next","done":120,"total":400}'
    echo 'private diagnostics'
    : > "$3/.venv/bin/python"
    : > "$3/.venv/bin/pdf2zh_next"
    exit 1`)
  await call('install', { root: dir, python: '/ignored' })
  await engine.pending
  assert.deepEqual(engine.status, { ready: false, stage: null, error: 'packages', indexes: engine.indexes })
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
  await stub('python3.12', `
    [ "$PIP_INDEX_URL" = 'https://mirrors.aliyun.com/pypi/simple/' ] || exit 1
    echo packages
    echo '{"phase":"install","done":7,"total":12}'
    exec /bin/sleep 30`)
  const previous = process.env.PIP_INDEX_URL
  await call('install', { index: 'aliyun' })
  for (let i = 0; i < 100 && !engine.progress; i++) await wait(10)
  assert.equal(process.env.PIP_INDEX_URL, previous)
  const status = await call('status')
  assert.equal(status.engine.stage, 'packages')
  assert.equal(status.engine.index, 'aliyun')
  assert.deepEqual(status.engine.progress, { phase: 'install', done: 7, total: 12 })
  assert.deepEqual(status.docs, [])
  await call('cancelInstall')
  assert.deepEqual(engine.status, { ready: false, stage: null, error: null, indexes: engine.indexes })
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

test('package index selection preserves private host defaults and rejects arbitrary URLs', async t => {
  const { engine, call } = await fixture(t)
  const previous = process.env.PIP_INDEX_URL
  t.after(() => {
    if (previous === undefined) delete process.env.PIP_INDEX_URL
    else process.env.PIP_INDEX_URL = previous
  })
  delete process.env.PIP_INDEX_URL
  assert.deepEqual(engine.status.indexes, ['auto', 'pypi', 'huawei', 'tuna', 'ustc', 'aliyun'])
  process.env.PIP_INDEX_URL = 'https://secret@example.invalid/simple/'
  assert.deepEqual(engine.status.indexes, ['default', 'auto', 'pypi', 'huawei', 'tuna', 'ustc', 'aliyun'])
  assert.doesNotMatch(JSON.stringify(engine.status), /secret/)
  for (const index of ['https://example.invalid/', '__proto__', ['aliyun'], null]) {
    await assert.rejects(call('install', { index }), /invalid/)
  }
  assert.equal(engine.pending, undefined)
})

test('polls with an unchanged library revision get only sanitized progress for the current step', async t => {
  const { engine, call } = await fixture(t)
  const { revision } = await call('status')
  const emit = data => engine.onInstallerLine(JSON.stringify(data))
  const bytes = { phase: 'download', name: 'pymupdf', done: 256, total: 0 }
  emit(bytes)
  assert(!engine.status.progress)
  engine.onInstallerLine('packages')
  emit({ ...bytes, url: 'https://secret@example.invalid' })
  engine.onInstallerLine('{invalid json')
  for (const invalid of [{ name: '/private' }, { phase: 'other' }, { done: -1 }, { total: 128 }, { done: '12' }]) {
    emit({ ...bytes, ...invalid })
  }
  assert.deepEqual((await call('status', { revision })).engine.progress, bytes)
  for (const event of [{ phase: 'cached', name: 'Pillow' }, { phase: 'resolve', name: 'pydantic_core', count: 6 },
    { phase: 'install', done: 0, total: 129 }]) {
    emit(event)
    assert.deepEqual(engine.status.progress, event)
  }
  engine.onInstallerLine('verify')
  emit(bytes)
  assert(!engine.status.progress)
})

test('Windows discovers the DSH runtime before py.exe without a registry entry', async t => {
  const { dir } = await fixture(t)
  const env = { DSH_HOME: join(dir, '中文 user') }
  const exe = join(env.DSH_HOME, 'dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe')
  assert.deepEqual(interpreterCandidates(true, env)[0], ['py.exe', '-3.12'])
  await mkdir(dirname(exe), { recursive: true })
  await writeFile(exe, '')
  assert.deepEqual(interpreterCandidates(true, env)[0], [exe])
  assert.deepEqual(interpreterCandidates(false, env)[0], ['python3.12'])
})

test('distinguish missing Python, unsupported versions and bootstrap failures', { skip: windows }, async t => {
  const { engine, call, stub } = await fixture(t)
  async function expectFailure(reason) {
    await call('install')
    await engine.pending
    assert.equal(engine.status.error, reason)
  }
  await expectFailure('python')
  await stub('python3', 'echo error:pythonVersion\nexit 78')
  await expectFailure('pythonVersion')
  for (const issue of ['venvModule', 'ensurepip', 'venvPython', 'venvPip']) {
    await stub('python3.12', `echo venv\necho error:${issue}\nexit 79`)
    await expectFailure(issue)
  }
})

test('skip broken Python, preserve useful errors and never retry after a mirror failure', { skip: windows }, async t => {
  const { engine, call, stub } = await fixture(t)
  await stub('python3.12', 'echo venv\necho error:pythonSsl\nexit 79')
  await call('install')
  await engine.pending
  assert.equal(engine.status.error, 'pythonSsl')
  await stub('python3.11', `
    [ "$PIP_INDEX_URL" = 'https://pypi.tuna.tsinghua.edu.cn/simple/' ] || exit 1
    echo packages
    echo error:forbidden
    echo error:private-diagnostics
    exit 1`)
  await stub('python3.10', 'echo verify\nexit 1')
  await call('install', { index: 'tuna' })
  await engine.pending
  assert.equal(engine.status.error, 'forbidden')
})

test('automatic setup accepts only a known mirror during the probe', async t => {
  const { engine } = await fixture(t)
  engine.index = 'auto'
  engine.onInstallerLine('probe')
  engine.onInstallerLine('index:https://example.invalid/')
  assert.equal(engine.status.index, 'auto')
  engine.onInstallerLine('index:huawei')
  engine.onInstallerLine('packages')
  engine.onInstallerLine('index:ustc')
  assert.equal(engine.status.index, 'huawei')
})

test('explicit engine check is isolated, reports safe failures and can be retried', { skip: windows }, async t => {
  const { engine, call } = await fixture(t)
  await assert.rejects(call('checkEngine'), /missing/)
  const python = executable(engine.root, 'python')
  await mkdir(dirname(python), { recursive: true })
  await writeFile(join(engine.root, '.ready'), '')
  await writeFile(executable(engine.root, 'pdf2zh_next'), '')
  await writeFile(python, '', { mode: 0o600 })
  assert.equal((await call('status')).engine.health, undefined)
  await call('checkEngine')
  await engine.checking
  assert.equal(engine.status.health, 'python')
  await rm(python)
  await writeFile(python, '#!/bin/sh\necho private-error >&2\nexit 1', { mode: 0o700 })
  await call('checkEngine')
  await engine.checking
  assert.equal(engine.status.health, 'imports')
  assert.equal(JSON.stringify(engine.status).includes('private-error'), false)
  await writeFile(python, '#!/bin/sh\n[ "$1" = -I ] || exit 1\n/bin/sleep 0.1')
  await call('checkEngine')
  const first = engine.checking
  await call('checkEngine')
  assert.equal(engine.checking, first)
  assert.equal((await call('status')).engine.health, 'checking')
  await first
  assert.equal(engine.status.health, 'ok')
  assert.equal((await call('status')).status, 'stopped')
})

test('Linux checks DSH private Python after versioned PATH commands', async t => {
  const { dir } = await fixture(t)
  const runtime = join(dir, '中文 runtime')
  const python = join(runtime, 'dependencies/python/bin/python3.12')
  await mkdir(dirname(python), { recursive: true })
  await writeFile(python, '')
  const candidates = interpreterCandidates(false, { DSH_PRIMARY_RUNTIME: runtime, DSH_HOME: dir })
  assert.deepEqual(candidates.slice(-2), [[python], ['python3']])
  assert.deepEqual(candidates[0], ['python3.12'])
  assert(!interpreterCandidates(false, { DSH_PRIMARY_RUNTIME: '.', DSH_HOME: dir }).flat().includes(python))
})

test('repair requires a failed check, ownership, confirmation and idle services', { skip: windows }, async t => {
  const { engine, stub, call, studio } = await fixture(t)
  await mkdir(dirname(executable(engine.root, 'python')), { recursive: true })
  for (const path of [executable(engine.root, 'python'), executable(engine.root, 'pdf2zh_next'), join(engine.root, '.ready')]) await writeFile(path, '')
  const repair = () => call('repairEngine', { confirm: true })
  await assert.rejects(repair())
  await call('checkEngine')
  await engine.checking
  await assert.rejects(repair())
  await writeFile(join(engine.root, '.dsh-pdf2zh'), '')
  assert(engine.status.canRepair)
  await assert.rejects(call('repairEngine'))
  studio.legacyBusy = () => true
  await assert.rejects(repair(), /engineBusy/)
  studio.legacyBusy = () => false
  await stub('python3.12', `echo bundle
    case "$*" in *--repair*) echo verify; /bin/sleep 0.1 ;; *) exit 1 ;; esac`)
  await repair()
  assert(!engine.status.ready)
  await assert.rejects(call('start'), /busy/)
  await engine.pending
  assert.equal(engine.status.error, null)
  assert.equal(engine.status.health, undefined)
  assert(engine.status.ready)
})
