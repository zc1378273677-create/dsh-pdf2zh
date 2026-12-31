// Exercise the real Node → venv → PDF adapter → Node round trip. Mock only
// model responses and the PDF layout engine (no private papers, assets or fees).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const pkg = process.argv[2]
const load = file => import(pathToFileURL(join(pkg, file)))
const { startBridge } = await load('index.js')
const { Engine } = await load('engine.js')
const { startWorker } = await load('studio.js')
const { executable, stopTree, windows } = await load('runtime.js')
const metadata = JSON.parse(readFileSync(join(pkg, 'package.json')))
assert(metadata.dsh.bundle.platforms.includes(process.platform))
const engine = new Engine(process.cwd())
assert(engine.installed)
execFileSync(executable(engine.root, 'pdf2zh_next'), ['--version'], { timeout: 30000 })
if (windows) {
  // Exercise Windows Python launcher discovery against the now complete venv.
  // The installer should acquire and release its lock without replacing it.
  await engine.setup()
  assert.equal(engine.error, null)
}
const calls = []
const bridge = await startBridge({
  listModels: async () => [{ id: 'sample' }],
  isModelInCatalog: async (provider, model) => provider === 'demo' && model === 'sample',
  async *stream({ messages }) {
    calls.push(messages[0].content[0].text)
    yield { type: 'text-delta', index: 0, text: '译文' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
})
const child = startWorker(engine, { ...bridge.env, PDF2ZH_TEST_WORKER: join(pkg, 'worker.py') },
  join(import.meta.dirname, 'test-worker.py'))
const closed = once(child, 'close')
const timeout = setTimeout(() => stopTree(child), 90000)
try {
  const source = join(engine.root, '测试 paper.pdf')
  const directory = join(engine.root, '文库 1')
  const options = { from: 'en', to: 'zh-CN', provider: 'demo', model: 'auto', pages: '1', mono: true, dual: false,
    glossary: false, tables: false, alternating: false, ignoreCache: true, ocr: false }
  child.stdin.write(JSON.stringify({ source, directory, options }) + '\n')
  const events = []
  for await (const line of createInterface({ input: child.stdio[3] ?? child.stdout })) {
    const event = JSON.parse(line)
    events.push(event.type)
    if (event.type === 'finish') {
      assert.deepEqual(event.outputs, ['mono'], `Worker failed: ${event.error}`)
      break
    }
  }
  assert.deepEqual(events, ['ready', 'progress', 'finish'])
  assert.equal(readFileSync(join(directory, 'mono.pdf'), 'utf8'), '译文')
  assert.equal(calls.filter(prompt => prompt === '纸张 {v1}').length, 8)
  console.log(`${process.platform}: packaged worker, UTF-8 paths and authenticated model bridge OK`)
} finally {
  clearTimeout(timeout)
  await stopTree(child)
  await closed
  bridge.close()
}
