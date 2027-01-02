import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, lstatSync, mkdirSync } from 'node:fs'
import { access, appendFile, chmod, copyFile, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { dataDir, openExplorer, windows } from './runtime.js'

const exec = promisify(execFile)
const maxSize = 100 * 1024 * 1024
const types = { mono: 'mono.pdf', dual: 'dual.pdf', glossary: 'glossary.csv' }
const idPattern = /^[a-f\d-]{36}$/i
const regular = async path => (await lstat(path).catch(() => null))?.isFile() === true
// Check only the edges of a PDF; never load large translations into memory.
async function available(path, kind) {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || !stat.size) return false
    if (kind === 'glossary') return true
    const file = await open(path, 'r')
    try {
      const head = Buffer.alloc(5), tail = Buffer.alloc(Math.min(1024, stat.size))
      await file.read(head, 0, head.length, 0)
      await file.read(tail, 0, tail.length, stat.size - tail.length)
      return head.equals(Buffer.from('%PDF-')) && tail.includes('%%EOF')
    } finally { await file.close() }
  } catch { return false }
}

// Parallelism, rate limits and cache policy do not change the requested files.
function translationKey(o, dual) {
  return JSON.stringify([o.provider ?? 'openai-codex', o.model, o.from, o.to, o.pages ?? '',
    !!o.tables, !!o.ocr, !!dual && !!o.alternating])
}

export class UserError extends Error {}
export function check(condition, message = 'invalid') {
  if (!condition) throw new UserError(message)
}

export function rates({ concurrency, qps }) {
  check(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 32 &&
    Number.isInteger(qps) && qps >= 0 && qps <= 32, 'rates')
  return { concurrency, qps } // 0 = follow concurrency
}

function filename(name) {
  check(typeof name === 'string' && /\.pdf$/i.test(name), 'pdf')
  const stem = basename(name).slice(0, -4).replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]/gu, '_').replace(/^[.\s]+/, '')
  // Reserve bytes for the language, output suffix and download counter.
  let title = ''
  for (const char of stem) {
    if (Buffer.byteLength(title + char) > 200) break
    title += char
  }
  // Windows reserves device names even with extensions (e.g. CON.en.pdf).
  if (windows && /^(?:con|prn|aux|nul|conin\$|conout\$|(?:lpt|com)[0-9¹²³]) *(?:\.|$)/iu.test(title)) title = '_' + title
  return (title || 'Document') + '.pdf'
}

async function checksum(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// Older releases appended _2, _3, ... for each click. Check those copies
// too, even if an earlier one has since been removed. Never follow links.
async function existingExport(dir, name, source) {
  const ext = extname(name)
  const pattern = new RegExp(`^${RegExp.escape(name.slice(0, -ext.length))}(?:_[1-9]\\d{0,4})?${RegExp.escape(ext)}$`, windows ? 'i' : '')
  const candidates = (await readdir(dir)).filter(file => pattern.test(file)).sort((a, b) => a.length - b.length)
  if (!candidates.length) return
  const { size } = await lstat(source)
  let expected
  for (const file of candidates) {
    const path = join(dir, file)
    const stat = await lstat(path).catch(() => null)
    if (!stat?.isFile() || stat.size !== size) continue
    expected ??= await checksum(source)
    if (await checksum(path).catch(() => null) === expected) return path
  }
}

async function downloads() {
  if (windows) return join(homedir(), 'Downloads', 'PDFMathTranslate')
  const { stdout } = await exec('xdg-user-dir', ['DOWNLOAD'], { timeout: 2000 }).catch(() => ({ stdout: '' }))
  const parent = stdout.trim().startsWith('/') ? stdout.trim() : join(homedir(), 'Downloads')
  return join(parent, 'PDFMathTranslate')
}

// No paths cross the RPC boundary as inputs. Only immutable originals and
// artifacts registered for a completed version can be opened or exported.
export class Library {
  uploads = new Map()
  covers = Promise.resolve()
  constructor(root = dataDir, downloadDir = downloads) {
    this.root = root
    this.downloadDir = downloadDir
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const stat = lstatSync(root)
    // LocalAppData inherits the Windows user profile ACL; reject junctions
    // and symlinks instead of treating Windows mode bits as Unix permissions.
    check(stat.isDirectory() && (windows || (stat.uid === process.getuid() && !(stat.mode & 0o077))), 'permissions')
    this.db = new DatabaseSync(join(root, 'library.db'))
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS docs (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL,
        pages INTEGER, trash INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
        status TEXT NOT NULL, created INTEGER NOT NULL, started INTEGER, finished INTEGER,
        options TEXT NOT NULL, outputs TEXT DEFAULT '[]', tokens INTEGER, error TEXT, legacy TEXT UNIQUE
      );
      CREATE INDEX IF NOT EXISTS jobs_doc ON jobs(doc);
      CREATE TABLE IF NOT EXISTS prefs (key TEXT PRIMARY KEY, value INTEGER);
    `)
    // Never replay a potentially billable translation on restart.
    this.interrupt()
    this.staging = join(root, 'incoming')
    mkdirSync(this.staging, { mode: 0o700, recursive: true })
    this.sweep = setInterval(() => this.cleanup(), 60_000)
    this.sweep.unref()
    void this.cleanup()
  }

  async cleanup() {
    const deadline = Date.now() - 15 * 60_000
    for (const [id, item] of this.uploads) if (item.time < deadline) this.uploads.delete(id)
    for (const id of await readdir(this.staging).catch(() => [])) {
      if (idPattern.test(id) && !this.uploads.has(id)) {
        const path = join(this.staging, id)
        if ((await lstat(path).catch(() => null))?.mtimeMs < deadline) await rm(path, { force: true }).catch(() => {})
      }
    }
  }

  interrupt() {
    this.db.prepare("UPDATE jobs SET status='failed', error='interrupted', finished=? WHERE status IN ('queued','running')").run(Date.now())
  }
  close() {
    clearInterval(this.sweep)
    this.interrupt()
    this.closed = true
    this.db.close()
  }
  get idle() { return this.db.prepare("SELECT value FROM prefs WHERE key='idle'").get()?.value ?? 15 }
  set idle(minutes) {
    check([0, 5, 15, 30, 60].includes(minutes))
    this.db.prepare("INSERT OR REPLACE INTO prefs VALUES ('idle', ?)").run(minutes)
  }
  get defaultRates() {
    const rows = this.db.prepare("SELECT key, value FROM prefs WHERE key IN ('concurrency','qps')").all()
    return { concurrency: 1, qps: 0, ...Object.fromEntries(rows.map(row => [row.key, row.value])) }
  }
  set defaultRates(input) {
    const { concurrency, qps } = rates(input)
    this.db.prepare("INSERT OR REPLACE INTO prefs VALUES ('concurrency', ?), ('qps', ?)").run(concurrency, qps)
  }
  folder(id) { return join(this.root, 'documents', id) }
  original(id) { return join(this.folder(id), 'original.pdf') }
  version(id, job) { return join(this.folder(id), 'translations', job) }
  doc(id, trashed = false) {
    const row = this.db.prepare('SELECT * FROM docs WHERE id=?').get(id)
    check(row && (trashed || !row.trash), 'missingDoc')
    return row
  }
  job(id) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
    check(row, 'missingDoc')
    return { ...row, options: JSON.parse(row.options), outputs: JSON.parse(row.outputs) }
  }
  list() {
    const docs = this.db.prepare('SELECT * FROM docs ORDER BY created DESC, rowid DESC').all()
    const jobs = this.db.prepare('SELECT * FROM jobs ORDER BY created DESC, rowid DESC').all()
    return { docs, jobs: jobs.map(row => ({ ...row, options: JSON.parse(row.options), outputs: JSON.parse(row.outputs) })) }
  }
  clearAttempts(ids) {
    check(Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string' && idPattern.test(id)))
    // Never delete a successful version, even if a stale client includes it.
    return this.db.prepare(`DELETE FROM jobs WHERE id IN (SELECT value FROM json_each(?))
      AND status IN ('failed','cancelled') AND legacy IS NULL AND outputs='[]'
      AND doc IN (SELECT id FROM docs WHERE trash=0)`).run(JSON.stringify(ids)).changes
  }
  active(id) {
    return this.db.prepare("SELECT id FROM jobs WHERE doc=? AND status IN ('running','queued')").get(id)
  }
  async edit({ id, action, name }) {
    const doc = this.doc(id, true)
    if (action === 'rename') {
      this.db.prepare('UPDATE docs SET name=? WHERE id=?').run(filename(name), id)
    } else {
      check(!this.active(id), 'busy')
      if (action === 'delete') {
        check(doc.trash)
        await rm(this.folder(id), { recursive: true, force: true })
        this.db.prepare('DELETE FROM docs WHERE id=?').run(id)
      } else {
        check(action === 'trash' || action === 'restore')
        this.db.prepare('UPDATE docs SET trash=? WHERE id=?').run(Number(action === 'trash'), id)
      }
    }
  }

  async begin({ name, size }) {
    check(Number.isSafeInteger(size) && size > 4 && size <= maxSize, 'size')
    check(this.uploads.size < 8, 'busy')
    const id = randomUUID()
    const item = { name: filename(name), size, count: 0, time: Date.now() }
    await writeFile(join(this.staging, id), '', { mode: 0o600, flag: 'wx' })
    this.uploads.set(id, item)
    return id
  }
  async append({ id, offset, data }) {
    const item = this.uploads.get(id)
    check(item && item.count === offset && typeof data === 'string' && data.length <= 350_000)
    const bytes = Buffer.from(data, 'base64')
    check(bytes.length && offset + bytes.length <= item.size)
    const path = join(this.staging, id)
    if (!offset && bytes.subarray(0, 5).toString() !== '%PDF-') {
      this.uploads.delete(id)
      await rm(path, { force: true })
      throw new UserError('pdf')
    }
    await appendFile(path, bytes)
    item.count += bytes.length
    item.time = Date.now()
    if (item.count !== item.size) return null
    this.uploads.delete(id)
    try { return await this.add(path, item.name) }
    finally { await rm(path, { force: true }) }
  }
  async add(path, name, created = Date.now()) {
    const stat = await lstat(path)
    check(stat.isFile() && stat.size <= maxSize, 'size')
    const hash = createHash('sha256')
    let first = true
    for await (const part of createReadStream(path)) {
      if (first) check(part.subarray(0, 5).toString() === '%PDF-', 'pdf')
      first = false
      hash.update(part)
    }
    check(!first, 'pdf')
    const id = hash.digest('hex')
    const duplicate = !!this.db.prepare('SELECT 1 FROM docs WHERE id=?').get(id)
    if (!duplicate || !await regular(this.original(id))) {
      await mkdir(this.folder(id), { mode: 0o700, recursive: true })
      const temp = join(this.folder(id), randomUUID())
      await copyFile(path, temp)
      await rename(temp, this.original(id))
      this.db.prepare('INSERT OR IGNORE INTO docs (id,name,size,created) VALUES (?,?,?,?)').run(id, filename(name), stat.size, created)
    }
    this.db.prepare('UPDATE docs SET trash=0 WHERE id=?').run(id)
    return { id, duplicate }
  }

  async missingPdfs(ids) {
    check(Array.isArray(ids) && ids.length <= 100 && ids.every(id => typeof id === 'string'))
    // Snapshot the rows before awaiting I/O. Only inspect PDFs until one version works.
    const rows = this.db.prepare(`SELECT jobs.doc, jobs.id, jobs.outputs FROM jobs JOIN docs ON docs.id=jobs.doc
      WHERE jobs.status='done' AND docs.trash=0 AND jobs.doc IN (SELECT value FROM json_each(?))
      ORDER BY jobs.rowid DESC`).all(JSON.stringify(ids))
    const missing = new Set(rows.map(row => row.doc))
    for (const {doc,id,outputs} of rows) {
      if (this.closed) break
      if (!missing.has(doc)) continue
      for (const kind of JSON.parse(outputs)) {
        if ((kind==='mono' || kind==='dual') && await available(join(this.version(doc,id),types[kind]),kind)) {
          missing.delete(doc)
          break
        }
      }
    }
    return [...missing]
  }

  async results(doc, requested) {
    this.doc(doc)
    const rows = this.db.prepare(`SELECT id, options, outputs, legacy FROM jobs
      WHERE doc=? AND status='done' ORDER BY finished DESC, rowid DESC`).all(doc)
    const results = [], seen = new Set()
    const target = requested && translationKey(requested, requested.dual)
    for (const row of rows) {
      const options = JSON.parse(row.options)
      if (requested && (row.legacy || translationKey(options, requested.dual) !== target)) continue
      const outputs = []
      for (const kind of JSON.parse(row.outputs)) {
        if (Object.hasOwn(types, kind) && await available(join(this.version(doc, row.id), types[kind]), kind)) outputs.push(kind)
      }
      if (requested && Object.keys(types).some(k => requested[k] && !outputs.includes(k))) continue
      if (!outputs.length) continue
      // Collapse only identical usable sets. Keep imports and older, more complete
      // versions; no database rows or files are removed by this projection.
      if (!requested && !row.legacy && options.model) {
        const key = translationKey(options, outputs.includes('dual')) + ':' + [...outputs].sort().join(',')
        if (seen.has(key)) continue
        seen.add(key)
      }
      results.push({ id: row.id, outputs })
      if (requested) break
    }
    return results
  }

  enqueue(doc, options) {
    this.doc(doc)
    check(!this.active(doc), 'busy')
    const id = randomUUID()
    this.db.prepare("INSERT INTO jobs(id,doc,status,created,options) VALUES (?,?,'queued',?,?)").run(id, doc, Date.now(), JSON.stringify(options))
    return id
  }
  next() { return this.db.prepare("SELECT id FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get()?.id }
  start(id) { this.db.prepare("UPDATE jobs SET status='running',started=? WHERE id=?").run(Date.now(), id) }
  finish(id, status, error = null, outputs = [], tokens = null) {
    this.db.prepare('UPDATE jobs SET status=?,finished=?,error=?,outputs=?,tokens=? WHERE id=?').run(status, Date.now(), error, JSON.stringify(outputs), tokens, id)
  }
  setPages(doc, pages) { this.db.prepare('UPDATE docs SET pages=? WHERE id=?').run(pages, doc) }

  thumbnail(id) {
    // A large grid should not fan out into dozens of Poppler processes.
    const result = this.covers.then(() => this.renderCover(id))
    this.covers = result.catch(() => {})
    return result
  }
  async renderCover(id) {
    check(!this.closed)
    const doc = this.doc(id)
    const dest = join(this.folder(id), 'cover.jpg')
    let image
    if (await regular(dest)) {
      image = await readFile(dest)
    } else {
      // Optional Poppler helper: browsing the library never starts Python.
      const { stdout } = await exec('pdftoppm', ['-singlefile', '-scale-to', '260', '-jpeg', this.original(doc.id)], { encoding: 'buffer', windowsHide: true, timeout: 6000, maxBuffer: 200_000 })
      check(stdout.length > 0 && stdout.length <= 200_000)
      image = stdout
      await writeFile(dest, image, { mode: 0o600, flag: 'wx' }).catch(() => {})
    }
    return image.toString('base64')
  }

  get customExportDir() {
    return this.db.prepare("SELECT value FROM prefs WHERE key='exportDir'").get()?.value
  }
  async exportSettings() {
    const dir = this.customExportDir
    return { path: dir ?? await this.downloadDir(), custom: !!dir }
  }
  async validateExportDir(path) {
    // Only a host picker can supply this path. Keep exports out of the
    // managed library/venv and never recreate missing external directories.
    check(typeof path === 'string' && isAbsolute(path) && !/[\0\r\n]/.test(path), 'exportDir')
    if (windows) check(/^[A-Za-z]:[\\/]/.test(path), 'exportDir')
    try {
      check((await lstat(path)).isDirectory(), 'exportDir')
      const dir = await realpath(path)
      const fromRoot = relative(await realpath(this.root), dir)
      check(isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('..' + sep), 'exportDir')
      await access(dir, constants.R_OK | constants.W_OK | (windows ? 0 : constants.X_OK))
      return dir
    } catch { throw new UserError('exportDir') }
  }
  async setExportDir(path) {
    if (path === null) {
      this.db.prepare("DELETE FROM prefs WHERE key='exportDir'").run()
    } else {
      const dir = await this.validateExportDir(path)
      check(!this.closed)
      // Non-numeric absolute paths retain TEXT storage in the existing prefs table.
      this.db.prepare("INSERT OR REPLACE INTO prefs VALUES ('exportDir', ?)").run(dir)
    }
  }

  async exportFile({ id, job, kind, details }) {
    const doc = this.doc(id)
    let source = this.original(id), name = doc.name
    if (kind !== 'original') {
      const version = this.job(job)
      check(version.doc === id && version.status === 'done' && version.outputs.includes(kind) && Object.hasOwn(types, kind))
      source = join(this.version(id, job), types[kind])
      name = `${doc.name.slice(0, -4)}.${version.options.to || 'translated'}.${types[kind]}`
    }
    check(await regular(source), 'missingDoc')
    const custom = kind !== 'original' && this.customExportDir
    const dir = custom || await this.downloadDir()
    if (custom) {
      // A parent may have been redirected since the user picked the folder.
      check(await this.validateExportDir(dir) === dir, 'exportDir')
    } else {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      check((await lstat(dir)).isDirectory(), 'permissions')
    }
    const result = (path, duplicate) => {
      this.lastExportDir = dir
      return details === true ? { path, duplicate } : path
    }
    const existing = await existingExport(dir, name, source)
    if (existing) return result(existing, true)
    for (let n = 1; n <= 10000; n++) {
      const path = join(dir, n === 1 ? name : name.replace(/\.[^.]+$/, `_${n}$&`))
      try {
        await copyFile(source, path, constants.COPYFILE_EXCL)
        if (!windows) await chmod(path, 0o600)
        return result(path, false)
      } catch (e) {
        if (custom && ['EACCES', 'EPERM', 'EROFS', 'ENOENT'].includes(e.code)) throw new UserError('exportDir')
        if (e.code !== 'EEXIST') throw e
      }
    }
    throw new UserError('export')
  }

  async openFolder(id) {
    // The saved-file banner must keep opening the actual export location
    // even if the user changes the preference afterwards.
    const dir = id ? this.folder(this.doc(id).id) : this.lastExportDir ?? await this.downloadDir()
    check((await lstat(dir)).isDirectory())
    if (windows) return openExplorer(dir)
    await exec('xdg-open', [dir], { timeout: 6000 })
  }

  // Import only recognized outputs paired with a regular original from one
  // legacy Gradio session. Never traverse user-supplied paths or move originals.
  async importLegacy(base) {
    const summary = { imported: 0, skipped: 0, failed: 0 }
    const folders = await readdir(base, { withFileTypes: true }).catch(e => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    for (const folder of folders) {
      if (!folder.isDirectory() || !idPattern.test(folder.name)) continue
      const dir = resolve(base, folder.name)
      const files = (await readdir(dir, { withFileTypes: true })).filter(f => f.isFile()).map(f => f.name)
      const groups = new Map()
      for (const file of files) {
        const match = file.match(/^(.+)\.([\w-]{1,20})\.(mono\.pdf|dual\.pdf|glossary\.csv)$/i)
        if (!match) continue
        const original = files.find(x => x.toLowerCase() === `${match[1]}.pdf`.toLowerCase())
        if (!original) continue
        const [, stem, to, suffix] = match
        const key = `${folder.name}/${stem}.${to}`
        if (!groups.has(key)) groups.set(key, { original, to, results: {} })
        groups.get(key).results[suffix.split('.')[0].toLowerCase()] = file
      }
      for (const [key, { original, to, results }] of groups) {
        if (!results.mono && !results.dual) continue
        if (this.db.prepare('SELECT 1 FROM jobs WHERE legacy=?').get(key)) { summary.skipped++; continue }
        let dest
        try {
          const created = Math.round((await lstat(join(dir, results.mono || results.dual))).mtimeMs)
          const { id } = await this.add(join(dir, original), original, created)
          const job = randomUUID()
          dest = this.version(id, job)
          await mkdir(dest, { recursive: true, mode: 0o700 })
          for (const [kind, file] of Object.entries(results)) {
            await copyFile(join(dir, file), join(dest, types[kind]))
          }
          this.db.prepare("INSERT INTO jobs (id,doc,status,created,finished,options,outputs,legacy) VALUES (?,?,'done',?,?,?,?,?)")
            .run(job, id, created, created, JSON.stringify({ to }), JSON.stringify(Object.keys(results)), key)
          summary.imported++
        } catch {
          if (dest) await rm(dest, { recursive: true, force: true })
          summary.failed++
        }
      }
    }
    return summary
  }
}
