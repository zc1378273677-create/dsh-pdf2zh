import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { executable, stopTree, windows } from './runtime.js'

export const pluginDir = dirname(realpathSync(fileURLToPath(import.meta.url)))
const pin = JSON.parse(readFileSync(join(pluginDir, 'engine/upstream.json'), 'utf8'))
const versions = ['3.12', '3.13', '3.11', '3.10']
// Only consider the host's own runtime locations. No registry edits or
// client-provided paths. install.py checks each interpreter before using it.
export function interpreterCandidates(win = windows, env = process.env) {
  if (!win) return [...versions.map(version => [`python${version}`]), ['python3']]
  const home = env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  const roots = [env.DSH_PRIMARY_RUNTIME, join(home, 'dsh-runtimes', 'dsh-primary-runtime')]
  const bundled = [...new Set(roots.filter(path => path && isAbsolute(path))
    .map(path => join(path, 'dependencies', 'python', 'python.exe')))]
  return [...bundled.filter(path => existsSync(path)).map(path => [path]),
    ...versions.map(version => ['py.exe', `-${version}`]), ['python.exe'], ['python3.exe']]
}
const issues = new Set(['pythonVersion', 'pythonSsl', 'pythonSqlite', 'venvModule', 'ensurepip', 'venv',
  'venvPython', 'venvPip', 'timeout', 'forbidden', 'certificate', 'network', 'wheel', 'disk', 'permissions'])
const stages = new Set(['directory', 'bundle', 'venv', 'probe', 'packages', 'verify'])
const packageIndexes = new Map(Object.entries(JSON.parse(readFileSync(join(pluginDir, 'engine/indexes.json'), 'utf8'))))

// Treat installer stdout as a narrow protocol. Never expose arbitrary pip
// output (or extra JSON fields containing paths or index credentials) to DSH.
function packageProgress(line) {
  if (!line.startsWith('{') || line.length > 256) return
  let data
  try { data = JSON.parse(line) } catch { return }
  const { phase, name, count, done, total } = data
  const named = typeof name === 'string' && /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/i.test(name)
  if (phase === 'cached' && named) return { phase, name }
  if (phase === 'resolve' && named && Number.isSafeInteger(count) && count > 0) return { phase, name, count }
  if (phase !== 'install' && !(phase === 'download' && named)) return
  const info = phase === 'install' ? { phase } : { phase, name }
  if (done === undefined && total === undefined) return info
  if (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || done < 0 || total < 0) return
  if (total ? done > total : phase !== 'download') return
  return { ...info, done, total }
}

function managed(root) {
  return existsSync(join(root, '.ready')) && existsSync(executable(root, 'python')) &&
    existsSync(executable(root, 'pdf2zh_next'))
}

// Only a plugin linked from the original integrations/dsh tree may use its
// parent venv. Never discover executables by walking up from node_modules.
export class Engine {
  stage = null
  progress = null
  error = null
  constructor(dataDir, plugin = pluginDir) {
    const project = resolve(plugin, '../..')
    this.source = plugin === join(project, 'integrations/dsh') &&
      existsSync(join(project, 'pdf2zh_next/translator/translator_impl/dsh.py')) &&
      existsSync(executable(project, 'python'))
    // This revision adds only a Windows transport. Reuse a complete compatible
    // Linux installation without forcing another download on existing users.
    const root = revision => join(dataDir, `engine-${pin.version}-${revision}`)
    this.root = this.source ? project : root(pin.revision)
    if (!windows && !this.source && !this.installed && pin.compatibleLinuxRevision) {
      const prior = root(pin.compatibleLinuxRevision)
      if (managed(prior)) this.root = prior
    }
  }

  get installed() {
    return this.source ? existsSync(executable(this.root, 'python')) : managed(this.root)
  }

  // The host may already point at a private index. Expose only IDs; its URL
  // may include credentials. Do not accept arbitrary URLs from the panel.
  get indexes() {
    const keys = ['auto', ...packageIndexes.keys()]
    if (process.env.PIP_INDEX_URL) keys.unshift('default')
    return keys
  }

  get status() {
    const status = { ready: this.installed, stage: this.stage, error: this.error }
    if (!status.ready) status.indexes = this.indexes
    if (this.stage) status.index = this.index
    if (this.progress) status.progress = this.progress
    return status
  }

  onInstallerLine(line) {
    if (stages.has(line)) {
      this.stage = line
      this.progress = null
    } else if (this.stage === 'probe' && this.index === 'auto' && line.startsWith('index:') && packageIndexes.has(line.slice(6))) {
      this.index = line.slice(6)
    } else if (line.startsWith('error:') && issues.has(line.slice(6))) {
      this.issue = line.slice(6)
    } else if (this.stage === 'packages') {
      const info = packageProgress(line)
      if (info) this.progress = info
    }
  }

  // Installation is explicit and outlives a panel mount. Do not block RPCs
  // (including uploads, polling and cancellation) while pip downloads packages.
  install(index = this.indexes[0]) {
    if (this.pending || this.source || this.installed) return
    if (!this.indexes.includes(index)) throw Error('invalid')
    this.index = index
    this.error = null
    this.cancelled = false
    this.pending = this.setup().catch(() => { this.error = this.stage }).finally(() => {
      if (this.cancelled || this.installed) this.error = null
      this.stage = this.progress = this.pending = this.child = null
    })
  }

  async setup() {
    const flags = this.index === 'auto' ? ['--auto'] : []
    const url = packageIndexes.get(this.index)
    const env = url ? { ...process.env, PIP_INDEX_URL: url } : process.env
    let rejected, incompatible
    for (const [python, ...args] of interpreterCandidates()) {
      this.issue = null
      this.stage = 'python'
      this.progress = null
      const child = this.child = spawn(python, [...args, '-I', join(pluginDir, 'engine/install.py'), this.root, ...flags], {
        env, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', value => this.onInstallerLine(value))
      const code = await new Promise(resolve => {
        child.once('error', () => resolve(78))
        child.once('close', resolve)
      })
      if (this.cancelled) return
      // A Windows py launcher may exist without the requested runtime. Never
      // retry another interpreter once an actual installation has failed.
      if (code === 79 && this.stage === 'venv') {
        rejected ??= this.issue || 'venv'
        continue
      }
      if (code === 78 && this.issue === 'pythonVersion') incompatible = this.issue
      if (code === 78 || this.stage === 'python') continue
      if (code === 0 && this.installed) return
      this.error = this.issue || this.stage
      return
    }
    this.error = rejected || incompatible || 'python'
  }

  async cancel() {
    this.cancelled = true
    await stopTree(this.child)
    await this.pending
  }
}
