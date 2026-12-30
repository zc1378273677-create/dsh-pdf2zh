import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const windows = process.platform === 'win32'
export const dataDir = windows
  ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'dsh-pdf2zh')
  : join(homedir(), '.local/share/dsh-pdf2zh')

export function executable(root, name) {
  return windows ? join(root, '.venv', 'Scripts', `${name}.exe`) : join(root, '.venv', 'bin', name)
}

// Never pass a document name or URL through cmd.exe. Both callers supply
// either a local directory selected by the library or a fixed loopback URL.
export function openExplorer(target) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(process.env.SystemRoot, 'explorer.exe'), [target], {
      windowsHide: true, stdio: 'ignore',
    })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
}

// A venv launcher, pip and BabelDOC may all have children. Only target the
// plugin's own live process, never an executable name or a PID sent by the UI.
export function stopTree(child) {
  if (!child?.pid || child.exitCode != null || child.signalCode != null) return
  if (!windows) {
    try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill() }
    return
  }
  return new Promise(resolve => {
    const taskkill = join(process.env.SystemRoot, 'System32', 'taskkill.exe')
    execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, error => {
      if (error && child.exitCode == null && child.signalCode == null) child.kill()
      resolve()
    })
  })
}
