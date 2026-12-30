// DSH host plugin. Local Unix socket or session-authenticated Windows named
// pipe; no TCP listener, agent session, tools or access to OAuth credentials.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmod, lstat, mkdir, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultProvider, providerModels } from './catalog.js'
import { windows } from './runtime.js'

const maxBytes = 1024 * 1024

class BridgeError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function readRequest(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new BridgeError(413, 'Translation input too large')
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new BridgeError(400, 'Invalid JSON')
  }
  const { model, messages, stream, tools } = body ?? {}
  const input = messages?.[0]
  if (typeof model !== 'string' || !model || stream || tools ||
      !Array.isArray(messages) || messages.length !== 1 || input?.role !== 'user' ||
      typeof input.content !== 'string' || !input.content.trim()) {
    throw new BridgeError(400, 'Expected one non-streaming PDF translation prompt')
  }
  return { model, text: input.content }
}

function tokenCounts({ inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 }) {
  // DSH reports disjoint counts, whereas OpenAI includes cache reads in the prompt.
  const prompt = inputTokens + cacheReadTokens + cacheWriteTokens
  return {
    prompt_tokens: prompt, completion_tokens: outputTokens, total_tokens: prompt + outputTokens,
    prompt_tokens_details: { cached_tokens: cacheReadTokens },
  }
}

async function translate(llm, provider, { model, text }, signal) {
  if (!await llm.isModelInCatalog(provider, model)) {
    throw new BridgeError(400, 'Check the provider and model ID in DSH')
  }
  signal.throwIfAborted()
  const blocks = new Map()
  let usage, finish
  for await (const chunk of llm.stream({
    provider, model, signal,
    system: 'Translate documents or extract terminology as requested. Preserve placeholders and return only the requested output format.',
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  })) {
    signal.throwIfAborted()
    // A block-end includes the assembled text, not another delta. Never include reasoning.
    if (chunk.type === 'text-delta') blocks.set(chunk.index, (blocks.get(chunk.index) ?? '') + chunk.text)
    if (chunk.type === 'block-end' && chunk.block.type === 'text') blocks.set(chunk.index, chunk.block.text)
    if (chunk.type === 'usage') usage = tokenCounts(chunk.usage)
    if (chunk.type === 'finish') finish = chunk.reason
  }
  const content = [...blocks.values()].join('')
  if (finish?.kind !== 'stop' || !content.trim()) {
    // Never relay upstream messages (which can contain document text), or cache partial results.
    const code = finish?.failure?.code
    if (['QUOTA', 'ACCOUNT_QUOTA', 'RATE_LIMIT'].includes(code)) {
      throw new BridgeError(403, 'Check quota or rate limits in DSH')
    }
    throw new BridgeError(502, 'Incomplete translation. Check provider login and model in DSH')
  }
  return {
    id: `chatcmpl-${randomUUID()}`, object: 'chat.completion',
    created: Math.floor(Date.now() / 1000), model, usage,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  }
}

function handler(llm, token) {
  const expected = token && Buffer.from(`Bearer ${token}`)
  return async (req, res) => {
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)])
    res.setHeader('Content-Type', 'application/json')
    try {
      if (expected) {
        const auth = Buffer.from(req.headers.authorization ?? '')
        if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
          throw new BridgeError(401, 'Missing or invalid local session')
        }
      }
      // The optional route is an opaque DSH catalog key, never a network URL.
      const route = req.url.match(/^\/v1\/(?:providers\/([^/]+)\/)?(models|chat\/completions)$/)
      if (!route) throw new BridgeError(404, 'Unknown PDF translation endpoint')
      let provider = defaultProvider
      if (route[1]) {
        try { provider = decodeURIComponent(route[1]) }
        catch { throw new BridgeError(400, 'Invalid DSH provider') }
      }
      if (req.method === 'GET' && route[2] === 'models') {
        const models = await providerModels(llm, provider)
        const data = models.map(({ id }) => ({ id, object: 'model', owned_by: provider }))
        res.end(JSON.stringify({ object: 'list', data }))
      } else if (req.method === 'POST' && route[2] === 'chat/completions') {
        const result = await translate(llm, provider, await readRequest(req), signal)
        res.end(JSON.stringify(result))
      } else {
        throw new BridgeError(404, 'Unknown PDF translation endpoint')
      }
    } catch (error) {
      const safe = error instanceof BridgeError ? error : new BridgeError(502, 'Check the provider in DSH')
      res.statusCode = safe.status
      res.end(JSON.stringify({ error: { message: safe.message, type: 'dsh_error' } }))
    }
  }
}

// A crash can leave a filesystem socket behind. Never unlink a running profile's socket.
async function removeStaleSocket(path) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) return
  if (!stat.isSocket() || stat.uid !== process.getuid()) throw new Error('Unsafe socket')
  const probe = createConnection(path)
  const code = await new Promise(resolve => {
    probe.once('connect', () => resolve('EADDRINUSE'))
    probe.once('error', error => resolve(error.code))
  })
  probe.destroy()
  if (code === 'ECONNREFUSED') await unlink(path)
}

async function unixSocket(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error('Expected a private pdf2zh-dsh directory')
  }
  const path = join(directory, 'chat.sock')
  await removeStaleSocket(path)
  return path
}

export async function startBridge(llm, directory = join(homedir(), '.cache', 'pdf2zh-dsh')) {
  // Pipe names are discoverable. The independent capability goes only to the
  // worker and optional WebUI, not process.env, argv, the panel or the disk.
  const env = windows ? {
    PDF2ZH_DSH_PIPE: randomBytes(16).toString('hex'),
    PDF2ZH_DSH_TOKEN: randomBytes(32).toString('hex'),
  } : {}
  const socketPath = windows ? `\\\\.\\pipe\\dsh-pdf2zh-${env.PDF2ZH_DSH_PIPE}` : await unixSocket(directory)
  const server = createServer(handler(llm, env.PDF2ZH_DSH_TOKEN))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  const close = () => {
    server.close()
    server.closeAllConnections()
  }
  try {
    if (!windows) await chmod(socketPath, 0o600)
  } catch (error) {
    close()
    throw error
  }
  return { close, socketPath, env }
}

export const name = 'dsh-pdf2zh'
export function apply(ctx) {
  // The optional integration must not prevent a profile without an LLM from booting.
  ctx.inject(['llm'], async scoped => {
    let bridge
    try {
      bridge = await startBridge(scoped.llm)
      scoped.effect(() => bridge.close)
    } catch (error) {
      scoped.logger(name).warn(`PDF translation socket unavailable: ${error.code ?? error.message}`)
      return
    }
    // A missing desktop API must not take down the CLI translation bridge.
    try {
      const { panelFor } = await import('./service.js')
      await scoped.plugin(panelFor(bridge.env))
    } catch (error) {
      scoped.logger(name).warn(`PDF translation panel unavailable: ${error.code ?? error.message}`)
    }
  })
}

export default { name, apply }
