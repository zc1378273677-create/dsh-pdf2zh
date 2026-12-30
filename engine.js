import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { executable, stopTree, windows } from './runtime.js'

export const pluginDir = dirname(realpathSync(fileURLToPath(import.meta.url)))
const pin = JSON.parse(readFileSync(join(pluginDir, 'engine/upstream.json'), 'utf8'))
const versions = ['3.12', '3.13', '3.11', '3.10']
const interpreters = windows
  ? [...versions.map(version => ['py.exe', `-${version}`]), ['python.exe'], ['python3.exe']]
  : [...versions.map(version => [`python${version}`]), ['python3']]
const stages = new Set(['directory', 'git', 'venv', 'packages', 'patch', 'verify'])

function managed(root) {
  return existsSync(join(root, '.ready')) && existsSync(executable(root, 'python')) &&
    existsSync(executable(root, 'pdf2zh_next'))
}

// Only a plugin linked from the original integrations/dsh tree may use its
// parent venv. Never discover executables by walking up from node_modules.
export class Engine {
  stage = null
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

  get status() {
    return { ready: this.installed, stage: this.stage, error: this.error }
  }

  // Installation is explicit and outlives a panel mount. Do not block RPCs
  // (including uploads, polling and cancellation) while pip downloads packages.
  install() {
    if (this.pending || this.source || this.installed) return
    this.stage = 'python'
    this.error = null
    this.cancelled = false
    this.pending = this.setup().catch(() => { this.error = this.stage }).finally(() => {
      if (this.cancelled || this.installed) this.error = null
      this.stage = this.pending = this.child = null
    })
  }

  async setup() {
    for (const [python, ...args] of interpreters) {
      this.stage = 'python'
      const child = this.child = spawn(python, [...args, '-I', join(pluginDir, 'engine/install.py'), this.root], {
        detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', value => { if (stages.has(value)) this.stage = value })
      const code = await new Promise(resolve => {
        child.once('error', () => resolve(78))
        child.once('close', resolve)
      })
      if (this.cancelled) return
      // A Windows py launcher may exist without the requested runtime. Never
      // retry another interpreter once an actual installation has failed.
      if (code === 78 || code === 79 || (windows && this.stage === 'python')) continue
      if (code === 0 && this.installed) return
      break
    }
    this.error = this.stage
  }

  async cancel() {
    this.cancelled = true
    await stopTree(this.child)
    await this.pending
  }
}
