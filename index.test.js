import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { catalog } from './catalog.js'
import { startBridge } from './index.js'
import { windows } from './runtime.js'

const prompt = { model: 'test', messages: [{ role: 'user', content: 'Translate {v1}' }] }
const path = '/v1/chat/completions'

async function bridge(t, stream) {
  const directory = await mkdtemp(join(tmpdir(), 'pdf2zh-'))
  const { close, socketPath, env } = await startBridge({
    listModels: async provider => [{ id: 'test', provider }],
    isModelInCatalog: async (provider, id) => ['openai-codex','senx'].includes(provider) && id === 'test',
    stream,
  }, directory)
  t.after(async () => {
    close()
    await rm(directory, { recursive: true, force: true })
  })
  const headers = windows ? { authorization: `Bearer ${env.PDF2ZH_DSH_TOKEN}` } : {}
  function send(url, body, auth = headers) {
    return new Promise((resolve, reject) => {
      const req = request({ socketPath, path: url, headers: auth, method: body ? 'POST' : 'GET' }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  }
  return { socketPath, send, directory, headers }
}

test('private socket and default provider, one user prompt, no tools or reasoning', async t => {
  let call
  const { send, socketPath, directory } = await bridge(t, async function* (options) {
    call = options
    yield { type: 'reasoning-delta', index: 0, text: 'not for the client' }
    yield { type: 'text-delta', index: 1, text: '译' }
    yield { type: 'block-end', index: 1, block: { type: 'text', text: '译文' } }
    yield { type: 'text-delta', index: 2, text: ' {v1}' }
    yield { type: 'usage', usage: { inputTokens: 6, cacheReadTokens: 4, outputTokens: 3 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  if (windows) {
    assert.ok(socketPath.startsWith('\\\\.\\pipe\\dsh-pdf2zh-'))
    assert.equal((await send('/v1/models', null, {})).status, 401)
    assert.equal((await send(path, prompt, { authorization: 'Bearer ' + '0'.repeat(64) })).status, 401)
    assert.equal(call, undefined)
  } else {
    assert.equal((await stat(socketPath)).mode & 0o777, 0o600)
    await assert.rejects(startBridge({}, directory), { code: 'EADDRINUSE' })
  }
  assert.equal((await send('/v1/models')).data.data[0].id, 'test')
  const { data, status } = await send(path, prompt)
  assert.equal(status, 200)
  assert.equal(call.provider, 'openai-codex')
  assert.equal(call.model, 'test')
  assert.equal(call.tools, undefined)
  assert.deepEqual(call.messages, [{ role: 'user', content: [{ type: 'text', text: 'Translate {v1}' }] }])
  assert.equal(data.choices[0].message.content, '译文 {v1}')
  assert.equal(data.usage.total_tokens, 13)
  assert.equal(data.usage.prompt_tokens_details.cached_tokens, 4)
})

test('invalid inputs never invoke a model', async t => {
  let calls = 0
  const { send } = await bridge(t, async function* () { calls++ })
  for (const invalid of [{ model: 'other' }, { stream: true }, { tools: [{}] }, { messages: [] }]) {
    assert.equal((await send(path, { ...prompt, ...invalid })).status, 400)
  }
  assert.equal((await send('/v1/responses', prompt)).status, 404)
  assert.equal((await send(path, { input: 'a'.repeat(1024 * 1024) })).status, 413)
  assert.equal(calls, 0)
})

test('truncated, failed and interrupted translations never return partial document text', async t => {
  let reason
  const { send } = await bridge(t, async function* () {
    yield { type: 'text-delta', index: 0, text: 'private' }
    if (reason) yield { type: 'finish', reason }
  })
  for (reason of [undefined, { kind: 'max-tokens' }, { kind: 'error', failure: { message: 'private', code: 'QUOTA' } }]) {
    const { status, data } = await send(path, prompt)
    assert.ok(status >= 400)
    assert.doesNotMatch(JSON.stringify(data), /private/)
  }
})

test('disconnect cancels the DSH call', { timeout: 3000 }, async t => {
  let started
  const ready = new Promise(resolve => { started = resolve })
  let cancelled
  const stopped = new Promise(resolve => { cancelled = resolve })
  const { socketPath, headers } = await bridge(t, async function* ({ signal }) {
    signal.addEventListener('abort', cancelled, { once: true })
    started()
    await stopped
    yield { type: 'finish', reason: { kind: 'aborted' } }
  })
  const req = request({ socketPath, headers, method: 'POST', path })
  req.on('error', () => {}) // expected on the caller's side after destroy()
  req.end(JSON.stringify(prompt))
  await ready
  req.destroy()
  await stopped
})

test('catalog preserves DSH names and provider order, skips unavailable and image-only models', async () => {
  const models = await catalog({
    listProviders: () => ['senx', 'offline', 'openai-codex'].map(id => ({ id })),
    async listModels(provider) {
      if (provider === 'offline') throw Error('offline')
      return [
        { id:'test', name:`Test ${provider}`, inputModalities:['text'] },
        { id:'image', name:'Image only', inputModalities:['image'] },
      ]
    },
  })
  assert.deepEqual(models, [
    { provider:'senx', id:'test', name:'Test senx' },
    { provider:'openai-codex', id:'test', name:'Test openai-codex' },
  ])
})

test('provider-qualified requests route identical model IDs without fallback', async t => {
  const calls = []
  const { send } = await bridge(t, async function* ({ provider, model }) {
    calls.push([provider, model])
    yield { type:'text-delta', index:0, text:'ok' }
    yield { type:'finish', reason:{ kind:'stop' } }
  })
  const base = '/v1/providers/senx'
  assert.equal((await send(base+'/models')).data.data[0].owned_by, 'senx')
  assert.equal((await send(base+'/chat/completions', prompt)).status, 200)
  assert.equal((await send('/v1/providers/missing/chat/completions', prompt)).status, 400)
  assert.deepEqual(calls, [['senx','test']])
})
