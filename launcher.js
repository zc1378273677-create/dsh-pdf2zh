import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Local DSH installations link the plugin directory into the desktop profile.
const project = resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), '../..')

async function probe(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/config`, {
      redirect: 'error', signal: AbortSignal.timeout(2000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return 'busy'
    }
    const config = await response.json()
    const dsh = config.components?.some(c => c.type === 'dropdown' && c.props?.value === 'DSH')
    return config.title?.startsWith('PDFMathTranslate') && dsh ? 'ready' : 'busy'
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? 'offline' : 'busy'
  }
}

function start(root, port) {
  const executable = join(root, '.venv/bin/pdf2zh_next')
  if (!existsSync(join(root, 'pdf2zh_next/main.py')) || !existsSync(executable)) return
  const env = { ...process.env, GRADIO_ANALYTICS_ENABLED: 'False' }
  for (const key of ['no_proxy', 'NO_PROXY']) env[key] = `127.0.0.1,localhost,${env[key] ?? ''}`
  return spawn(executable, [
    '--gui', '--dsh', '--no-browser', '--ui-lang', 'zh', '--server-port', String(port),
    '--enabled-services', 'DSH', '--disable-gui-sensitive-input', '--disable-config-auto-save',
    '--qps', '1', '--pool-max-workers', '1', '--term-qps', '1', '--term-pool-max-workers', '1',
  ], { cwd: root, env, stdio: 'ignore' })
}

function defaultBrowser(url) {
  return new Promise((resolve, reject) => {
    const opener = spawn('xdg-open', [url], { stdio: 'ignore', detached: true })
    // Some desktops keep xdg-open alive for the whole browser session.
    const timer = setTimeout(resolve, 1500)
    opener.once('error', error => { clearTimeout(timer); reject(error) })
    opener.once('exit', code => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('Browser unavailable'))
    })
    opener.unref()
  })
}

export function createLauncher(root = project, port = 7860, openBrowser = defaultBrowser) {
  let child, pending, opening
  let closed = false

  async function ensureReady() {
    const status = await probe(port)
    if (closed) return 'failed'
    if (status !== 'offline') return status
    if (!child) {
      child = start(root, port)
      if (!child) return 'missing'
      child.once('error', () => { child = undefined })
      child.once('close', () => { child = undefined })
    }
    // Warmup can take minutes on first use. A retry should join the same child.
    const deadline = Date.now() + 20_000
    while (child && !closed) {
      await wait(350)
      if (!child || closed) break
      const state = await probe(port)
      if (state !== 'offline') return state
      if (Date.now() > deadline) return 'warming'
    }
    return 'failed'
  }

  return {
    ensure() {
      pending ??= ensureReady().finally(() => { pending = undefined })
      return pending
    },
    open() {
      opening ??= this.ensure().then(async status => {
        if (status !== 'ready' || closed) return closed ? 'failed' : status
        // Always use the verified local WebUI, never a URL supplied by the panel.
        try { await openBrowser(`http://127.0.0.1:${port}/`) }
        catch { return 'browser' }
        return 'ready'
      }).finally(() => { opening = undefined })
      return opening
    },
    async close() {
      closed = true
      const owned = child
      if (!owned) return
      // Do not leave a dying server for the next plugin instance to reuse.
      await new Promise(resolve => {
        const timeout = setTimeout(() => owned.kill('SIGKILL'), 3000)
        owned.once('close', () => {
          clearTimeout(timeout)
          resolve()
        })
        owned.kill()
      })
    },
  }
}
