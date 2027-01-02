import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { Library } from './library.js'
import { Studio } from './studio.js'

const options = { from: 'en', to: 'zh-CN', model: 'auto', pages: '1-3,5', dual: true }
const bytes = tag => Buffer.from(`%PDF-1.7\n${tag}\n%%EOF`)

async function fixture(t, directoryPicker) {
  const root = await mkdtemp(join(tmpdir(), 'pdf2zh-studio-'))
  const library = new Library(join(root, 'data'), () => join(root, 'downloads'))
  const workers = []
  const models = async () => [
    { provider: 'senx', id: 'catalog-model', name: 'Other route' },
    { provider: 'openai-codex', id: 'catalog-model', name: 'Codex model' },
  ]
  const engine = { installed: true, root, cancel() {} }
  const studio = new Studio({ library, models, engine, directoryPicker, spawnWorker() {
    const worker = new EventEmitter()
    worker.stdin = new PassThrough()
    worker.stdio = { 3: new PassThrough() }
    worker.send = event => worker.stdio[3].write(JSON.stringify(event) + '\n')
    workers.push(worker)
    return worker
  } })
  t.after(async () => {
    if (!studio.closed) await studio.close()
    await rm(root, { recursive: true, force: true })
  })
  const call = (action, args) => studio.run({ ...args, action })
  async function upload(tag, name = `${tag}.pdf`) {
    const file = bytes(tag)
    const id = await call('begin', { name, size: file.length })
    const append = (offset, part) => call('append', { id, offset, data: part.toString('base64') })
    assert.equal(await append(0, file.subarray(0, 6)), null)
    return append(6, file.subarray(6))
  }
  return { root, library, studio, workers, call, upload }
}

test('upload is local, content-addressed, bounded and does not overwrite downloads', async t => {
  const { call, upload, workers, root } = await fixture(t)
  const { id } = await upload('one', '../one.pdf')
  assert.deepEqual(await upload('one', 'copy.pdf'), { id, duplicate: true })
  const status = await call('status')
  assert.equal(status.docs.length, 1)
  assert.equal(status.docs[0].name, 'one.pdf')
  assert.equal((await call('status', { revision: status.revision })).docs, undefined)
  await assert.rejects(call('begin', { name: 'large.pdf', size: 101 * 1024 ** 2 }), /size/)
  await assert.rejects(call('begin', { name: 'image.png', size: 50 }), /pdf/)
  const invalid = await call('begin', { name: 'fake.pdf', size: 8 })
  await assert.rejects(call('append', { id: invalid, offset: 1, data: 'YWJj' }), /invalid/)
  await assert.rejects(call('append', { id: invalid, offset: 0, data: 'YWJj' }), /pdf/)
  await assert.rejects(call('export', { id: '../../', kind: 'original' }), /missingDoc/)
  const args = { id, kind: 'original' }
  assert.equal(await call('export', args), join(root, 'downloads/one.pdf'))
  const first = join(root, 'downloads/one.pdf')
  assert.deepEqual(await call('export', { ...args, details: true }), { path: first, duplicate: true })
  await writeFile(first, bytes('two')) // same size, different content
  const second = join(root, 'downloads/one_2.pdf')
  assert.deepEqual(await call('export', { ...args, details: true }), { path: second, duplicate: false })
  assert.deepEqual(await readFile(first), bytes('two'))
  assert.deepEqual(await readFile(second), bytes('one'))
  await rm(first)
  assert.deepEqual(await call('export', { ...args, details: true }), { path: second, duplicate: true })
  await assert.rejects(lstat(first), { code: 'ENOENT' })
  assert.equal(workers.length, 0)
})

test('legacy sessions are copied once, grouped by original, and export is version-scoped', async t => {
  const { root, library, workers, upload } = await fixture(t)
  const old = join(root, 'pdf2zh_files')
  for (const tag of ['a','b']) {
    const dir = join(old, randomUUID())
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'paper.pdf'), bytes('paper'))
    await writeFile(join(dir, 'paper.zh-CN.dual.pdf'), bytes(tag))
    await writeFile(join(dir, 'paper.zh-CN.glossary.csv'), 'word,词')
    await symlink(join(dir, 'paper.pdf'), join(dir, 'paper.zh-CN.mono.pdf'))
    await writeFile(join(dir, 'unmatched.en.mono.pdf'), bytes('orphan'))
  }
  assert.deepEqual(await library.importLegacy(old), { imported: 2, skipped: 0, failed: 0 })
  assert.deepEqual(await library.importLegacy(old), { imported: 0, skipped: 2, failed: 0 })
  const { docs, jobs } = library.list()
  assert.equal(docs.length, 1)
  assert.equal(jobs.length, 2)
  const id = docs[0].id, job = jobs[0].id
  assert.equal(jobs[0].status, 'done')
  assert.deepEqual(jobs[0].outputs.sort(), ['dual', 'glossary'])
  assert.equal(await readFile(await library.exportFile({ id, job, kind: 'glossary' }), 'utf8'), 'word,词')
  const other = await upload('other')
  await assert.rejects(library.exportFile({ id: other.id, job, kind:'dual' }), /invalid/)
  await assert.rejects(library.exportFile({ id, job, kind:'mono' }), /invalid/)
  assert.equal(workers.length, 0)
})

test('enqueue starts one worker on demand, records progress, cancels and retries safely', async t => {
  const { call, workers, upload, library } = await fixture(t)
  const a = await upload('a'), b = await upload('b')
  const request = { ids: [a.id, b.id], options }
  await assert.rejects(call('enqueue', { ...request, options: { ...options, pages: '3-1' } }), /pages/)
  await assert.rejects(call('enqueue', { ...request, options: { ...options, model: 'other' } }), /provider/)
  assert.equal(workers.length, 0)
  await call('enqueue', request)
  await call('start')
  assert.equal(workers.length, 1)
  assert.equal((await call('status')).status, 'starting')
  await assert.rejects(call('enqueue', request), /busy/)
  workers[0].send({ type: 'ready' })
  const { current } = await call('status')
  assert.equal(current.doc, a.id)
  const saved = JSON.parse(workers[0].stdin.read()).options
  assert.equal(saved.model, 'catalog-model')
  assert.equal(saved.provider, 'openai-codex')
  assert.equal(saved.modelName, 'Codex model')
  await assert.rejects(call('stop'), /busy/)
  await assert.rejects(call('trash', { id:b.id }), /busy/)
  workers[0].send({ type:'progress', progress: 57, stage: 'Typesetting', pages: 9 })
  assert.equal((await call('status')).current.progress, 57)
  assert.equal(library.doc(a.id).pages, 9)
  await call('cancel', { id: current.id })
  assert.equal(library.job(current.id).status, 'cancelled')
  assert.equal(workers.length, 2)
  workers[1].send({ type: 'ready' })
  workers[0].send({ type: 'finish', outputs: ['dual'] })
  assert.equal((await call('status')).current.doc, b.id)
  await call('retry', { id: current.id })
  workers[1].send({ type: 'finish', error: 'translation' })
  const retry = (await call('status')).current
  assert.equal(retry.doc, a.id)
  assert.notEqual(retry.id, current.id)
  workers[1].send({ type:'finish', outputs:['dual'], tokens:55 })
  assert.equal(library.job(retry.id).tokens, 55)
  assert.equal((await call('status')).status, 'ready')
  await assert.rejects(call('retry', { id: retry.id }), /invalid/)
})

test('idle shutdown only affects a ready worker and may be disabled', async t => {
  const { call, workers, upload } = await fixture(t)
  const { id } = await upload('idle')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await call('start')
  workers[0].send({ type:'ready' })
  assert.equal((await call('status')).idle, 15)
  t.mock.timers.tick(14 * 60_000)
  assert.equal((await call('status')).status, 'ready')
  await call('enqueue', { ids:[id], options })
  t.mock.timers.tick(30 * 60_000)
  assert.equal((await call('status')).status, 'running')
  workers[0].send({ type:'finish', outputs:['dual'] })
  t.mock.timers.tick(15 * 60_000)
  assert.equal((await call('status')).status, 'stopped')
  await call('idle', { minutes:0 })
  await call('restart')
  workers[1].send({ type:'ready' })
  t.mock.timers.tick(60 * 60_000)
  assert.equal((await call('status')).status, 'ready')
  await call('stop')
})

test('reopening the library keeps documents but never replays unfinished work', async t => {
  const { call, studio, upload, library } = await fixture(t)
  const { id } = await upload('resume')
  await call('defaultRates', { concurrency: 5, qps: 2 })
  await call('rename', { id, name:'New.pdf' })
  await call('enqueue', { ids:[id], options })
  await studio.close()
  const reopened = new Library(library.root)
  try {
    assert.deepEqual(reopened.defaultRates, { concurrency: 5, qps: 2 })
    assert.equal(reopened.next(), undefined)
    assert.equal(reopened.list().jobs[0].error, 'interrupted')
    assert.equal(reopened.doc(id).name, 'New.pdf')
    await assert.rejects(reopened.edit({ id, action:'delete' }), /invalid/)
    await reopened.edit({ id, action:'trash' })
    await reopened.edit({ id, action:'restore' })
    assert.equal(reopened.doc(id).trash, 0)
    await reopened.edit({ id, action:'trash' })
    await reopened.edit({ id, action:'delete' })
    assert.deepEqual(reopened.list(), { docs:[], jobs:[] })
  } finally { reopened.close() }
})

test('explicit provider, concurrency and QPS are validated and pinned per job', async t => {
  const { call, upload, workers } = await fixture(t)
  const { id } = await upload('parallel')
  const submit = extra => call('enqueue', { ids:[id], options:{ ...options, ...extra } })
  assert.deepEqual((await call('status')).defaultRates, { concurrency:1, qps:0 })
  await assert.rejects(submit({ provider:'missing' }), /provider/)
  for (const invalid of [{ concurrency:0 }, { concurrency:33 }, { qps:-1 }, { qps:1.1 }]) {
    await assert.rejects(submit(invalid), /rates/)
    await assert.rejects(call('defaultRates', { concurrency:4, qps:2, ...invalid }), /rates/)
  }
  await call('defaultRates', { concurrency:4, qps:0 })
  assert.equal(workers.length, 0)
  await submit({ provider:'senx', model:'catalog-model' })
  workers[0].send({ type:'ready' })
  const first = JSON.parse(workers[0].stdin.read()).options
  assert.equal(first.provider, 'senx')
  assert.equal(first.modelName, 'Other route')
  assert.equal(first.concurrency, 4)
  assert.equal(first.qps, 4)
  workers[0].send({ type:'finish', error:'translation' })
  await call('defaultRates', { concurrency:1, qps:0 })
  await call('retry', { id:(await call('status')).jobs[0].id })
  assert.deepEqual(JSON.parse(workers[0].stdin.read()).options, first)
  workers[0].send({ type:'finish', outputs:['dual'] })
  await submit({ concurrency:8, qps:2 })
  const override = JSON.parse(workers[0].stdin.read()).options
  assert.equal(override.concurrency, 8)
  assert.equal(override.qps, 2)
  assert.deepEqual((await call('status')).defaultRates, { concurrency:1, qps:0 })
})

test('export keeps non-ASCII names and avoids Windows devices and paths', async t => {
  const { call, upload, root } = await fixture(t)
  const { id } = await upload('unicode', '目录/论文 版本.pdf')
  const save = () => call('export', { id, kind: 'original' })
  assert.equal(await save(), join(root, 'downloads/论文 版本.pdf'))
  if (process.platform === 'win32') {
    await call('rename', { id, name: '..\\COM1.en.pdf' })
    assert.equal(await save(), join(root, 'downloads/_COM1.en.pdf'))
  }
})

test('a picked folder persists for mono, dual and glossary exports only; reset preserves existing files', async t => {
  let selection
  const { root, library, studio, call } = await fixture(t, () => ({ kind: 'native', pick: async () => selection }))
  const original = join(root, 'downloads')
  assert.deepEqual(await call('exportDirectory'), { path: original, custom: false })
  const src = join(root, 'import', randomUUID())
  selection = join(root, '译文 和术语表')
  await mkdir(selection)
  const dir = await realpath(selection)
  await mkdir(src, { recursive: true })
  await writeFile(join(src, '论文.pdf'), bytes('original'))
  for (const kind of ['mono', 'dual']) await writeFile(join(src, `论文.zh-CN.${kind}.pdf`), bytes(kind))
  await writeFile(join(src, '论文.zh-CN.glossary.csv'), 'word,词')
  await library.importLegacy(join(root, 'import'))
  const [{ id: job, doc: id }] = library.list().jobs
  const expected = { path: dir, custom: true }
  assert.deepEqual(await call('exportDirectory', { mode: 'choose', path: root }), expected)
  selection = null
  assert.equal(await call('exportDirectory', { mode: 'choose' }), null)
  assert.deepEqual(await call('exportDirectory'), expected)
  assert.equal(await call('export', { id, kind: 'original' }), join(original, '论文.pdf'))
  assert.equal(await call('export', { id, job, kind: 'mono', path: root }), join(dir, '论文.zh-CN.mono.pdf'))
  await studio.close()
  const reopened = new Library(library.root, () => original)
  const again = new Studio({ library: reopened })
  assert.deepEqual(await again.run({ action: 'exportDirectory' }), expected)
  const save = kind => again.run({ action: 'export', id, job, kind })
  assert.equal(await save('dual'), join(dir, '论文.zh-CN.dual.pdf'))
  const csv = await save('glossary')
  assert.equal(csv, join(dir, '论文.zh-CN.glossary.csv'))
  assert.equal(await save('glossary'), csv)
  await assert.rejects(lstat(join(dir, '论文.zh-CN.glossary_2.csv')), { code: 'ENOENT' })
  assert.deepEqual(await again.run({ action: 'exportDirectory', mode: 'reset' }), { path: original, custom: false })
  assert.equal(reopened.lastExportDir, dir)
  assert.equal(await save('glossary'), join(original, '论文.zh-CN.glossary.csv'))
  assert.equal(await readFile(csv, 'utf8'), 'word,词')
  await again.close()
})

test('only a host picker can set the folder; stale, redirected and library destinations fail closed', async t => {
  let selection
  const { root, library, studio, call, upload, workers } = await fixture(t, () => ({ kind: 'native', pick: () => selection }))
  const choose = () => call('exportDirectory', { mode: 'choose' })
  await assert.rejects(call('exportDirectory', { mode: 'set', path: root }), /invalid/)
  const link = join(root, 'redirect')
  const dir = join(root, 'papers')
  await mkdir(dir)
  await symlink(dir, link, process.platform === 'win32' ? 'junction' : 'dir')
  for (selection of [link, library.root, library.staging, 'relative', join(root, 'missing'), join(library.root, 'library.db')]) {
    await assert.rejects(choose(), /exportDir/)
  }
  assert.equal((await call('exportDirectory')).custom, false)
  selection = dir
  await choose()
  const { id } = await upload('paper')
  await call('enqueue', { ids: [id], options })
  workers[0].send({ type: 'ready' })
  const job = (await call('status')).current.id
  await mkdir(library.version(id, job), { recursive: true })
  await writeFile(join(library.version(id, job), 'dual.pdf'), bytes('translation'))
  workers[0].send({ type: 'finish', outputs: ['dual'] })
  await rm(dir, { recursive: true })
  await assert.rejects(call('export', { id, job, kind: 'dual' }), /exportDir/)
  await assert.rejects(lstat(dir), { code: 'ENOENT' })
  studio.directoryPicker = () => ({ kind: 'browse' })
  await assert.rejects(choose(), /picker/)
  assert((await call('exportDirectory')).custom)
  await call('exportDirectory', { mode: 'reset' })
  assert.equal(await call('export', { id, job, kind: 'dual' }), join(root, 'downloads/paper.zh-CN.dual.pdf'))
})

test('a pending native folder chooser does not block uploads, cannot overlap and closes with DSH', async t => {
  const pick = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('closed'))))
  const { studio, call, upload } = await fixture(t, () => ({ kind: 'native', pick }))
  const pending = call('exportDirectory', { mode: 'choose' })
  await assert.rejects(call('exportDirectory', { mode: 'choose' }), /busy/)
  await assert.rejects(call('exportDirectory', { mode: 'reset' }), /busy/)
  await upload('file')
  assert.equal((await call('status')).docs.length, 1)
  await studio.close()
  assert.equal(await pending, null)
})

test('worker startup failures surface safe diagnostics and allow a retry', async t => {
  const { call, studio, workers } = await fixture(t)
  const log = []
  studio.logger = { warn: message => log.push(message) }
  for (const [code, reason] of [[81, 'startupImport'], [82, 'startupAssets'], [83, 'startupCache'], [84, 'startupNetwork']]) {
    await call('start')
    workers.at(-1).emit('exit', code)
    assert.equal((await call('status')).error, reason)
    assert.match(log.at(-1), new RegExp(reason))
  }
  await call('start')
  workers.at(-1).send({ type: 'ready' })
  assert.equal((await call('status')).error, null)
})

test('asset status is scoped to startup and never forwards download URLs', async t => {
  const { call, workers } = await fixture(t)
  await call('start')
  const worker = workers[0]
  worker.send({ type: 'assets', kind: 'fonts', source: 'github', done: 1, total: 3, url: 'https://secret@host' })
  worker.send({ type: 'assets', kind: 'fonts', source: 'https://secret@host', done: 2, total: 3 })
  assert.deepEqual((await call('status')).assets, { kind: 'fonts', source: 'github', done: 1, total: 3, received: 0, size: 0 })
  worker.send({ type: 'ready' })
  assert.equal((await call('status')).assets, null)
})

test('reuse matching output subsets without a worker; confirm only the matching version', async t => {
  const { call, upload, workers, library } = await fixture(t)
  const { id } = await upload('reuse')
  const saved = { ...options, model: 'catalog-model', provider: 'openai-codex', mono: true, glossary: true }
  const job = library.enqueue(id, saved)
  const dir = library.version(id, job)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'dual.pdf'), bytes('dual'))
  await writeFile(join(dir, 'mono.pdf'), bytes('mono'))
  library.finish(job, 'done', null, ['dual','mono','glossary'])
  const plan = extra => call('plan', { ids:[id], options:{ ...saved, glossary:false, ...extra } })
  assert.deepEqual(await plan({ mono:false, concurrency:8, qps:4 }), { [id]:job })
  for (const extra of [{pages:''}, {model:'other'}, {provider:'senx'}, {ocr:true}, {tables:true}, {alternating:true}, {glossary:true}]) assert.deepEqual(await plan(extra), {})
  const request = { ids:[id], options }
  assert.deepEqual(await call('enqueue', request), { skipped:1 })
  assert.deepEqual(await call('enqueue', { ...request, confirmed:{ [id]:'stale' } }), { skipped:1 })
  assert.equal(workers.length, 0)
  await call('enqueue', { ...request, confirmed:{ [id]:job } })
  assert.equal(workers.length, 1)
  workers[0].send({ type:'ready' })
  workers[0].send({ type:'finish', error:'translation' })
  await assert.rejects(call('retry', {id:(await call('status')).jobs[0].id}), /existing/)
  assert.deepEqual(await plan({}), { [id]:job })
  await writeFile(join(dir, 'dual.pdf'), '%PDF-truncated')
  assert.deepEqual(await plan({}), {})
  assert.deepEqual(await call('results',{id}), [{id:job,outputs:['mono']}])
  const other = await upload('another')
  await call('enqueue',{ids:[id,other.id], options:{...options,mono:true,dual:false}})
  const jobs = (await call('status')).jobs.filter(j=>['queued','running'].includes(j.status))
  assert.deepEqual(jobs.map(j=>j.doc),[other.id])
})

test('clearAttempts removes only confirmed failed/cancelled records, never files or active jobs', async t => {
  const {call,library,upload} = await fixture(t)
  const {id} = await upload('history')
  const finish = (status, outputs=[]) => {
    const job = library.enqueue(id,options)
    library.finish(job,status,null,outputs)
    return job
  }
  const done = finish('done',['dual']), failed = finish('failed'), cancelled = finish('cancelled')
  const protectedJob = finish('failed',['dual'])
  const queued = library.enqueue(id,options)
  const path = library.version(id,done)
  await mkdir(path,{recursive:true})
  await writeFile(join(path,'dual.pdf'),bytes('saved'))
  const ids = [done,failed,cancelled,protectedJob,queued]
  const {revision} = await call('status')
  await assert.rejects(call('clearAttempts',{ids}),/invalid/)
  assert.equal(await call('clearAttempts',{ids,confirm:true}),2)
  const state = await call('status',{revision})
  assert.deepEqual(state.jobs.map(j=>j.id),[queued,protectedJob,done])
  assert.deepEqual(await readFile(join(path,'dual.pdf')),bytes('saved'))
  assert.deepEqual(await readFile(library.original(id)),bytes('history'))
  assert.equal(await call('clearAttempts',{ids,confirm:true}),0)
})

test('library versions collapse equivalent outputs but preserve variants and fall back when a newer file breaks', async t => {
  const {library,call,upload}=await fixture(t)
  const {id}=await upload('versions')
  async function save(extra, outputs=['mono','dual']) {
    const job=library.enqueue(id,{...options,mono:true,model:'example',...extra})
    const dir=library.version(id,job)
    await mkdir(dir,{recursive:true})
    for (const kind of outputs) await writeFile(join(dir,kind+'.pdf'),bytes(job))
    library.finish(job,'done',null,outputs)
    return job
  }
  const old=await save({qps:1}), latest=await save({qps:8,concurrency:8},['dual','mono'])
  const other=await save({provider:'other'}), pages=await save({pages:'1'}), alt=await save({alternating:true})
  const versions=async()=> (await call('results',{id})).map(row=>row.id)
  assert.deepEqual(await versions(),[alt,pages,other,latest])
  assert.equal((await call('status')).jobs.length,5)
  await rm(join(library.version(id,latest),'dual.pdf'))
  assert.deepEqual(await versions(),[alt,pages,other,latest,old])
  await rm(join(library.version(id,latest),'mono.pdf'))
  assert.deepEqual(await versions(),[alt,pages,other,old])
  assert.deepEqual(await readFile(join(library.version(id,old),'dual.pdf')),bytes(old))
})

test('missingPdfs checks older translations, not just the latest attempt or glossary', async t => {
  const {library,call,upload,workers} = await fixture(t)
  const {id} = await upload('availability')
  const other = await upload('untranslated')
  const missing = () => call('missingPdfs',{ids:[id,other.id]})
  const first = library.enqueue(id,options)
  const dir = library.version(id,first)
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'dual.pdf'),bytes('ok'))
  library.finish(first,'done',null,['dual'])
  const newer = library.enqueue(id,options)
  await mkdir(library.version(id,newer),{recursive:true})
  await writeFile(join(library.version(id,newer),'glossary.csv'),'test,测试')
  library.finish(newer,'done',null,['mono','glossary'])
  library.finish(library.enqueue(id,options),'failed','provider')
  assert.deepEqual(await missing(),[])
  await writeFile(join(dir,'dual.pdf'),'%PDF-truncated')
  assert.deepEqual(await missing(),[id])
  await rm(join(dir,'dual.pdf'))
  assert.deepEqual(await missing(),[id])
  await writeFile(join(dir,'dual.pdf'),bytes('recovered'))
  assert.deepEqual(await missing(),[])
  await assert.rejects(call('missingPdfs',{ids:Array(101).fill(id)}),/invalid/)
  assert.equal(workers.length,0)
})

test('asset prewarm starts only after an opted-in successful install and submits no jobs', async t => {
  const {studio,call,workers}=await fixture(t)
  const engine=studio.engine
  engine.install=()=>{engine.pending=Promise.resolve().finally(()=>{engine.pending=null})}
  await call('install')
  engine.cancelled=true
  await call('install',{prewarm:true})
  engine.cancelled=false
  engine.error='packages'
  await call('install',{prewarm:true})
  assert.equal(workers.length,0)
  engine.error=null
  await call('install',{prewarm:true})
  assert.equal(workers.length,1)
  workers[0].send({type:'assets',kind:'fonts',done:2,total:4,bytesDone:512,bytesTotal:4096,rate:32})
  assert.equal((await call('status')).assets.bytesDone,512)
  workers[0].send({type:'ready'})
  assert.equal(workers[0].stdin.read(),null)
})
