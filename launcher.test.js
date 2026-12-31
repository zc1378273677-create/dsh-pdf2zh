import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createLauncher } from './launcher.js'

const config = {
  title: 'PDFMathTranslate - test',
  components: [{ type: 'dropdown', props: { value: 'DSH' } }],
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('only reuse a DSH WebUI, never stop a manually launched instance', async t => {
  let response = { ...config, title: 'Unrelated app' }
  const server = createServer((req, res) => res.end(JSON.stringify(response)))
  const port = await listen(server)
  t.after(() => server.close())
  const urls = []
  const launcher = createLauncher(undefined, port, async url => urls.push(url))
  assert.equal(await launcher.open(), 'busy')
  assert.deepEqual(urls, [])
  response = { ...config, components: [] }
  assert.equal(await launcher.ensure(), 'busy')
  response = config
  assert.equal(await launcher.ensure(), 'ready')
  assert.deepEqual(urls, [])
  const first = launcher.open()
  assert.equal(launcher.open(), first)
  assert.equal(await first, 'ready')
  assert.deepEqual(urls, [`http://127.0.0.1:${port}/`])
  await launcher.close()
  assert.equal(server.listening, true)
})

test('cold start runs one fixed local CLI, without opening the system browser', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'pdf2zh-launch-'))
  const server = createServer()
  const port = await listen(server)
  await new Promise(resolve => server.close(resolve))
  const launcher = createLauncher(root, port)
  t.after(async () => {
    await launcher.close()
    await rm(root, { recursive: true, force: true })
  })
  assert.equal(await launcher.ensure(), 'missing')
  await mkdir(join(root, 'pdf2zh_next'))
  await writeFile(join(root, 'pdf2zh_next/main.py'), '')
  await mkdir(join(root, '.venv/bin'), { recursive: true })
  await writeFile(join(root, '.venv/bin/pdf2zh_next'), `#!/usr/bin/env node
    const args = process.argv.slice(2)
    require('node:fs').appendFileSync('calls', JSON.stringify(args) + '\\n')
    require('node:http').createServer((req, res) => {
      res.end(JSON.stringify(${JSON.stringify(config)}))
    }).listen(Number(args[args.indexOf('--server-port') + 1]), '127.0.0.1')
  `, { mode: 0o700 })
  const first = launcher.ensure()
  assert.equal(first, launcher.ensure())
  assert.equal(await first, 'ready')
  assert.equal(await launcher.ensure(), 'ready')
  const args = JSON.parse(await readFile(join(root, 'calls'), 'utf8'))
  for (const flag of ['--gui', '--dsh', '--no-browser', '--disable-gui-sensitive-input']) {
    assert.ok(args.includes(flag))
  }
  assert.ok(!args.includes('--share'))
  await launcher.close()
  await assert.rejects(fetch(`http://127.0.0.1:${port}/config`), e => e.cause?.code === 'ECONNREFUSED')
})
