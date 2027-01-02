import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { defaultProvider } from './catalog.js'
import { Engine, pluginDir } from './engine.js'
import { executable, stopTree, windows } from './runtime.js'
import { check, Library, rates, UserError } from './library.js'

// Only interpret worker.py startup codes before the ready event.
const startupErrors = new Map([[81, 'startupImport'], [82, 'startupAssets'], [83, 'startupCache'], [84, 'startupNetwork']])
const languages = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'it', 'pt', 'ar']

function settings(input, defaults) {
  check(input && languages.includes(input.from) && languages.includes(input.to) && input.from !== input.to, 'languages')
  const { from, to, provider = defaultProvider, model, pages } = input
  check(typeof pages === 'string' && pages.length <= 128 && (!pages || pages.split(',').every(part => {
    const match = part.match(/^([1-9]\d{0,5})(?:-([1-9]\d{0,5}))?$/)
    return match && (!match[2] || Number(match[1]) <= Number(match[2]))
  })), 'pages')
  check(typeof provider === 'string' && provider && typeof model === 'string' && model, 'provider')
  const { concurrency, qps } = rates({ ...defaults, ...input })
  const options = { from, to, provider, model, pages, concurrency, qps: qps || concurrency }
  for (const key of ['mono', 'dual', 'glossary', 'tables', 'alternating', 'ignoreCache', 'ocr']) options[key] = input[key] === true
  check(options.mono || options.dual, 'format')
  return options
}

export function startWorker({ root: project, source, installed }, bridgeEnv, script = join(pluginDir, 'worker.py')) {
  check(installed, 'missing')
  const python = executable(project, 'python')
  const flags = source ? ['-u'] : ['-I', '-u']
  return spawn(python, [...flags, '-X', 'utf8', script], {
    cwd: project, detached: !windows, windowsHide: true,
    stdio: windows ? ['pipe', 'pipe', 'ignore'] : ['pipe', 'ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...bridgeEnv, PYTHONUTF8: '1', PYTHONPATH: project, GRADIO_ANALYTICS_ENABLED: 'False' },
  })
}

// This controller belongs to the plugin, not a panel mount. Only the queue
// head runs; status changes never start a second copy of the same document.
export class Studio {
  status = 'stopped'
  revision = 1
  error = null
  current = null
  child = null
  serial = Promise.resolve()
  constructor({ library = new Library(), models, directoryPicker, logger, engine = new Engine(library.root), spawnWorker = startWorker, bridgeEnv } = {}) {
    this.engine = engine
    this.library = library
    this.models = models
    this.directoryPicker = directoryPicker
    this.logger = logger
    this.spawnWorker = engine => spawnWorker(engine, bridgeEnv)
  }

  idle() {
    clearTimeout(this.timer)
    const minutes = this.library.idle
    if (this.status === 'ready' && minutes) {
      this.timer = setTimeout(() => this.stop(), minutes * 60_000)
      this.timer.unref()
    }
  }
  start() {
    if (this.child || this.closed) return
    this.status = 'starting'
    this.error = null
    this.revision++
    let child
    try { child = this.spawnWorker(this.engine) }
    catch (e) { this.fail(e instanceof UserError ? e.message : 'startup'); return }
    this.child = child
    const onExit = code => {
      if (this.child !== child) return
      this.fail(this.status === 'starting' ? startupErrors.get(code) || 'startup' : 'worker', code)
    }
    child.once('error', onExit)
    child.once('exit', onExit)
    child.stdin.on('error', onExit)
    const channel = child.stdio[3] ?? child.stdout
    channel.on('error', onExit)
    const events = createInterface({ input: channel })
    events.on('line', line => {
      if (this.child !== child) return
      try { this.event(JSON.parse(line)) } catch { this.fail('worker') }
    })
  }
  stop() {
    clearTimeout(this.timer)
    const child = this.child
    this.child = null
    this.status = 'stopped'
    this.assets = null
    this.error = null
    this.revision++
    return stopTree(child)
  }
  fail(reason, code) {
    if (this.status === 'starting') {
      this.logger?.warn(`PDF worker startup failed: ${reason} (exit ${Number.isInteger(code) ? code : 'unknown'})`)
    }
    this.stop()
    this.status = 'failed'
    this.error = reason
    if (this.current) this.library.finish(this.current.id, 'failed', reason)
    this.current = null
    while (this.library.next()) this.library.finish(this.library.next(), 'failed', reason)
  }
  event(data) {
    if (data.type === 'assets' && this.status === 'starting') {
      const { kind, source, done, total, received = 0, size = 0 } = data
      if (!['fonts', 'cmap', 'models', 'verify'].includes(kind) ||
          (source !== undefined && !['modelscope', 'hf-mirror', 'github', 'huggingface'].includes(source)) ||
          ![done, total, received, size].every(n => Number.isSafeInteger(n) && n >= 0) || !total || done > total || (size && received > size)) return
      const { bytesDone, bytesTotal, rate } = data
      this.assets = { kind, source, done, total, received, size }
      if ([bytesDone, bytesTotal, rate].every(n => Number.isSafeInteger(n) && n >= 0) && (!bytesTotal || bytesDone <= bytesTotal)) {
        Object.assign(this.assets, { bytesDone, bytesTotal, rate })
      }
    } else if (data.type === 'ready') {
      this.assets = null
      this.status = 'ready'
      this.revision++
      this.pump()
    } else if (this.current && data.type === 'progress') {
      if (data.pages) {
        this.library.setPages(this.current.doc, data.pages)
        this.revision++
      }
      this.current.progress = data.progress
      this.current.stage = data.stage
    } else if (this.current && data.type === 'finish') {
      if (data.error) this.library.finish(this.current.id, 'failed', data.error)
      else this.library.finish(this.current.id, 'done', null, data.outputs, data.tokens)
      this.current = null
      this.status = 'ready'
      this.revision++
      this.pump()
    }
  }
  pump() {
    if (this.current) return
    const id = this.library.next()
    if (!id) return this.idle()
    if (!this.child) return this.start()
    if (this.status !== 'ready') return
    clearTimeout(this.timer)
    const { doc, options } = this.library.job(id)
    this.current = { id, doc, progress: 0, stage: 'prepare' }
    this.library.start(id)
    this.status = 'running'
    this.revision++
    const command = { source: this.library.original(doc), directory: this.library.version(doc, id), options }
    this.child.stdin.write(JSON.stringify(command) + '\n')
  }
  async exportDirectory(mode) {
    const lib = this.library
    if (mode === undefined) return lib.exportSettings()
    check(!this.picker, 'busy')
    if (mode === 'reset') {
      await lib.setExportDir(null)
    } else {
      check(mode === 'choose')
      // Never accept a writable path via RPC. Only the host's native dialog
      // can select one, and dismissing it does not reset an earlier choice.
      const controller = this.picker = new AbortController()
      try {
        let path
        try {
          const picker = this.directoryPicker?.()
          check(picker?.kind === 'native', 'picker')
          path = await picker.pick(controller.signal)
        } catch {
          if (controller.signal.aborted) return null
          throw new UserError('picker')
        }
        if (path === null || this.closed) return null
        await lib.setExportDir(path)
      } finally { this.picker = null }
    }
    return lib.exportSettings()
  }
  run(request) {
    // The OS folder dialog must not block uploads, translation or cancellation.
    if (request?.action === 'exportDirectory') return this.handle(request)
    // Serialize edits/uploads; keep read-only polling and cover generation off this lane.
    if (['status', 'cover', 'models', 'folder', 'missingPdfs'].includes(request?.action)) return this.handle(request)
    const result = this.serial.then(() => this.handle(request))
    this.serial = result.catch(() => {})
    return result
  }
  async optionsFor(input, defaults = this.library.defaultRates) {
    const options = settings(input, defaults)
    // Pin auto to the actual catalog entry for reproducible version history.
    const models = await this.models().catch(() => [])
    const selected = models.find(m => m.provider === options.provider && (options.model === 'auto' || m.id === options.model))
    check(selected, 'provider')
    options.model = selected.id
    options.modelName = selected.name
    check(!this.closed)
    return options
  }
  async handle(request) {
    check(!this.closed && request)
    const lib = this.library
    const { action, id } = request
    if (['start', 'restart', 'enqueue', 'retry'].includes(action)) {
      check(!this.engine.pending, 'busy')
      check(this.engine.installed, 'missing')
    }
    switch (action) {
      case 'repairEngine':
        check(!this.child && !this.current && !lib.next() && !this.legacyBusy?.(), 'engineBusy')
        check(this.engine.canRepair && request.confirm === true)
        this.engine.install(undefined, true)
        break
      case 'checkEngine':
        check(this.engine.installed, 'missing')
        this.engine.checkHealth()
        break
      case 'install': {
        const engine = this.engine
        const previous = engine.pending
        engine.install(request.index)
        // Only an explicitly requested, newly started installation may prewarm.
        if (request.prewarm === true && engine.pending && !previous) {
          engine.pending.then(() => {
            if (!this.closed && !engine.cancelled && !engine.error && engine.installed && !engine.pending) this.start()
          })
        }
        break
      }
      case 'cancelInstall': await this.engine.cancel(); break
      case 'status':
        return { status: this.status, error: this.error, assets: this.assets ?? null, engine: this.engine.status, current: this.current, idle: lib.idle, defaultRates: lib.defaultRates,
          revision: this.revision, ...(request.revision === this.revision ? {} : lib.list()) }
      case 'models': return this.models()
      case 'cover': return lib.thumbnail(id)
      case 'folder': return lib.openFolder(id)
      case 'export': return lib.exportFile(request)
      case 'exportDirectory': return this.exportDirectory(request.mode)
      case 'begin': return lib.begin(request)
      case 'append': {
        const result = await lib.append(request)
        if (result) this.revision++
        return result
      }
      case 'import': {
        const result = await lib.importLegacy(join(this.engine.root, 'pdf2zh_files'))
        this.revision++
        return result
      }
      case 'rename': case 'trash': case 'restore': case 'delete':
        await lib.edit(request); this.revision++; break
      case 'defaultRates': lib.defaultRates = request; break
      case 'idle': lib.idle = request.minutes; this.idle(); break
      case 'start': this.start(); break
      case 'restart': case 'stop':
        check(!this.current && !lib.next(), 'busy')
        await this.stop()
        if (action === 'restart') this.start()
        break
      case 'clearAttempts': {
        check(request.confirm === true)
        const count = lib.clearAttempts(request.ids)
        if (count) this.revision++
        return count
      }
      case 'missingPdfs': return lib.missingPdfs(request.ids)
      case 'results': return lib.results(id)
      case 'plan': case 'enqueue': {
        // Preview uses the catalog ID already resolved by the panel, never starts a worker.
        const options = action === 'plan' ? settings(request.options, lib.defaultRates) : await this.optionsFor(request.options)
        const ids = request.ids
        check(Array.isArray(ids) && ids.length && ids.length <= 100 && new Set(ids).size === ids.length)
        const matches = {}
        for (const doc of ids) {
          const [match] = await lib.results(doc, options)
          if (match) matches[doc] = match.id
        }
        if (action === 'plan') return matches
        check(!this.closed)
        // Only explicit confirmation of this exact successful job allows a rerun.
        const pending = ids.filter(doc => !matches[doc] || request.confirmed?.[doc] === matches[doc])
        for (const doc of pending) check(!lib.active(doc), 'busy')
        if (!pending.length) return { skipped: ids.length }
        for (const doc of pending) lib.enqueue(doc, options)
        this.revision++
        this.pump()
        break
      }
      case 'retry': {
        const job = lib.job(id)
        check(job.status === 'failed' || job.status === 'cancelled')
        const options = await this.optionsFor(job.options, { concurrency: 1, qps: 1 })
        check(!(await lib.results(job.doc, options)).length, 'existing')
        check(!this.closed)
        lib.enqueue(job.doc, options)
        this.revision++
        this.pump()
        break
      }
      case 'cancel': {
        const job = lib.job(id)
        check(['queued', 'running'].includes(job.status))
        lib.finish(id, 'cancelled')
        if (this.current?.id === id) { this.current = null; await this.stop() }
        this.revision++
        this.pump()
        break
      }
      default: throw new UserError('invalid')
    }
    return null
  }
  async close() {
    this.closed = true
    this.picker?.abort()
    await this.stop()
    await this.serial
    await this.engine.cancel()
    await stopTree(this.engine.probe)
    await this.engine.checking
    this.library.close()
  }
}
