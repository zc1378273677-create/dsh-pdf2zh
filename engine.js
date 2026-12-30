import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const pluginDir = dirname(realpathSync(fileURLToPath(import.meta.url)))
const pin = JSON.parse(readFileSync(join(pluginDir, 'engine/upstream.json'), 'utf8'))
const interpreters = ['python3.12', 'python3.13', 'python3.11', 'python3.10', 'python3']
const stages = new Set(['directory', 'git', 'venv', 'packages', 'patch', 'verify'])

// Only a plugin linked from the original integrations/dsh tree may use its
// parent venv. Never discover executables by walking up from node_modules.
export class Engine {
  stage = null
  error = null
  constructor(dataDir, plugin = pluginDir) {
    const project = resolve(plugin, '../..')
    this.source = plugin === join(project, 'integrations/dsh') &&
      existsSync(join(project, 'pdf2zh_next/translator/translator_impl/dsh.py')) &&
      existsSync(join(project, '.venv/bin/python'))
    this.root = this.source ? project : join(dataDir, `engine-${pin.version}-${pin.revision}`)
  }

  get installed() {
    return existsSync(join(this.root, '.venv/bin/python')) && (this.source ||
      (existsSync(join(this.root, '.ready')) && existsSync(join(this.root, '.venv/bin/pdf2zh_next'))))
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
    for (const python of interpreters) {
      const child = this.child = spawn(python, ['-I', join(pluginDir, 'engine/install.py'), this.root], {
        detached: true, stdio: ['ignore', 'pipe', 'ignore'],
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', value => { if (stages.has(value)) this.stage = value })
      const code = await new Promise(resolve => {
        child.once('error', () => resolve(78))
        child.once('close', resolve)
      })
      if (this.cancelled) return
      if (code === 78 || code === 79) continue // Unsupported Python or no venv support
      if (code === 0 && this.installed) return
      break
    }
    this.error = this.stage
  }

  async cancel() {
    this.cancelled = true
    // pip and venv are children of our dedicated process group on Linux.
    if (this.child?.pid) {
      try { process.kill(-this.child.pid, 'SIGTERM') } catch { /* already exited */ }
    }
    await this.pending
  }
}
