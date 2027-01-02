import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

// Run the shipped factory and its mount effects without requiring a DSH install.
async function mount(t, loopback = true, status = {}, responses = {}) {
  const slots = new Map(), calls = [], requests = [], cleanup = []
  let bundle, locale, contribution
  const code = await readFile(new URL('./client.js', import.meta.url), 'utf8')
  runInNewContext(code, { window: { __ModuleLoader__: { load: entry => { bundle = entry } } }, setTimeout, clearTimeout })
  let rendered = false
  // A test can rerender one child with stable state slots and its initial effects.
  let cursor = 0, initial = false
  const values = []
  const renderChild = (child, first = false) => {
    cursor = 0; initial = first
    const result = child.type(child.props)
    initial = false
    return result
  }
  const react = {
    useRef: current => ({current}),
    useState(value) {
      const i = cursor++
      if (initial) values[i] = value
      return [values[i], next => { values[i] = next }]
    },
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect(fn) { if (initial) cleanup.push(fn()); else if (!rendered) { rendered = true; fn() } },
    useSyncExternalStore: (_, snapshot) => snapshot(),
  }
  const plugin = bundle.factory(id => id === 'react' ? react : {})
  plugin.apply({
    effect(fn) { cleanup.push(fn()) },
    locale: { register(ns, { zh }) { locale = zh }, bind: () => key => locale[key] },
    remote: { $mount: async value => { contribution = value }, $host: { isLoopback: loopback } },
    get(key) {
      assert.equal(key, 'remote.pdf2zh')
      return { async dispatch(text) {
        const request = JSON.parse(text)
        requests.push(request)
        const { action } = request
        calls.push(action)
        if (Object.hasOwn(responses, action)) return { ok:true, value:{data:responses[action]} }
        return { ok: true, value: { data: action === 'models' ? [{ provider:'sample', id:'test', name:'Test' }] : { status: 'stopped', docs: [], jobs: [], ...status } } }
      } }
    },
    slots: {
      inject: (slot, register) => register(),
      register(opts, component) { slots.set(opts.name, { opts, component }) },
    },
  })
  t.after(() => cleanup.forEach(fn => fn?.()))
  return { slots, calls, contribution, requests, renderChild }
}

test('register a global PDF panel and a matching sidebar entry without starting Python', async t => {
  const { slots, calls, contribution } = await mount(t)
  assert.equal(slots.has('sidebar.panellist.actions'), false)
  const row = slots.get('sidebar.panellist')
  assert.equal(row.opts.id, 'dsh-pdf2zh')
  assert.equal(row.opts.label(), 'PDF 翻译')
  assert.equal(slots.get('sidebar.panellist.trailing').opts.id, row.opts.id)
  const main = slots.get('main')
  assert.equal(main.opts.key, row.opts.id)
  assert.deepEqual(calls, [])
  const dispatch = contribution.descriptors.find(d => d.method === 'dispatch')
  assert.equal(dispatch.parameters[0].wire, 'request')
  const { validate } = dispatch.parameters[0].codec.create()['~standard']
  assert.ok(validate({}).issues)
  assert.equal(validate('json').value, 'json')
  assert.equal(main.component().props.className, 'pz')
  await setImmediate()
  assert.deepEqual(calls.sort(), ['models', 'status'])
})

test('non-loopback clients cannot browse the local library', async t => {
  const { slots, calls } = await mount(t, false)
  slots.get('main').component()
  await setImmediate()
  assert.deepEqual(calls, [])
})

// Walk the built JSX with the lightweight React stub, not the source text.
function findElement(tree, type) {
  if (tree?.type === type || tree?.type?.name === type) return tree
  for (const child of tree?.children ?? []) {
    const found = findElement(child, type)
    if (found) return found
  }
}

test('a fresh panel exposes a working install action and does not install automatically', async t => {
  const { slots, calls } = await mount(t, true, { engine: { ready: false } })
  const panel = slots.get('main').component
  panel()
  await setImmediate()
  const setup = findElement(panel(), 'EngineSetup')
  const button = findElement(setup.type(setup.props), 'Button')
  assert.equal(button.children[0], '安装翻译引擎')
  assert(!calls.includes('install'))
  await button.props.onClick()
  assert.equal(calls.filter(action => action === 'install').length, 1)
})

test('an old backend without engine status offers a restart hint and a working recheck', async t => {
  const status = {}
  const { slots, calls } = await mount(t, true, status)
  const panel = slots.get('main').component
  panel()
  await setImmediate()
  const setup = findElement(panel(), 'EngineSetup')
  const warning = setup.type(setup.props)
  assert.match(JSON.stringify(warning), /完全退出 DSH/)
  const button = findElement(warning, 'Button')
  assert.equal(button.children[0], '重新检测')
  status.engine = { ready: false }
  button.props.onClick()
  await setImmediate()
  const updated = findElement(panel(), 'EngineSetup')
  assert.equal(findElement(updated.type(updated.props), 'Button').children[0], '安装翻译引擎')
  assert(!calls.includes('install'))
})

test('the install picker shares its selection and sends only a package index ID on click', async t => {
  const { slots, requests } = await mount(t, true, { engine: { ready: false, indexes: ['default', 'auto', 'pypi', 'huawei', 'tuna', 'ustc', 'aliyun'] } })
  const panel = slots.get('main').component
  panel()
  await setImmediate()
  const render = () => {
    const setup = findElement(panel(), 'EngineSetup')
    return setup.type(setup.props)
  }
  const picker = findElement(render(), 'select')
  assert.equal(picker.props.value, 'default')
  assert.match(JSON.stringify(picker), /自动选择.*华为云.*中国科大/)
  picker.props.onChange({ target: { value: 'tuna' } })
  assert.equal(findElement(render(), 'select').props.value, 'tuna')
  assert(!requests.some(x => x.action === 'install'))
  await findElement(render(), 'Button').props.onClick()
  assert.deepEqual(requests.find(x => x.action === 'install'), { action: 'install', index: 'tuna' })
})

test('the setup bar distinguishes file bytes, unknown lengths, package counts and verification', async t => {
  const { slots } = await mount(t, true, { engine: { ready: false, stage: 'packages' } })
  const panel = slots.get('main').component
  panel()
  await setImmediate()
  const setup = findElement(panel(), 'EngineSetup')
  const render = (progress, stage = 'packages') => setup.type({ state: { engine: { stage, progress, index: 'aliyun' } } })
  const file = { phase: 'download', name: 'pymupdf', done: 1048576, total: 4194304 }
  const download = render(file)
  const bar = findElement(download, 'progress')
  assert.equal(bar.props.value, file.done)
  assert.equal(bar.props.max, file.total)
  assert.match(bar.props['aria-valuetext'], /当前文件：1.0 MB \/ 4.0 MB.*阿里云/)
  assert.match(JSON.stringify(download), /pymupdf.*25/)
  assert.equal(findElement(download, 'Button').children[0], '取消安装')
  assert(!findElement(download, 'select'))
  const installing = render({ phase: 'install', done: 29, total: 100 })
  assert.equal(findElement(installing, 'progress').props.value, 29)
  assert.match(JSON.stringify(installing), /已安装 29 \/ 100 个包/)
  for (const [view, label] of [[render({ ...file, total: 0 }), /已下载 1.0 MB/],
    [render({ phase: 'cached', name: 'numpy' }), /读取缓存/],
    [render({ phase: 'resolve', count: 8, name: 'scipy' }), /已识别 8 个包/],
    [render(file, 'probe'), /正在检测依赖下载源/], [render(file, 'verify'), /正在验证/]]) {
    assert.equal(findElement(view, 'progress').props.value, undefined)
    assert.match(JSON.stringify(view), label)
    assert.doesNotMatch(JSON.stringify(view), /%/)
  }
  assert(!findElement(render(file, null), 'progress'))
})

test('startup shows the selected resource mirror and real progress', async t => {
  const { slots } = await mount(t, true, { engine: { ready: true }, status: 'starting',
    assets: { kind: 'models', source: 'modelscope', done: 3, total: 4, received: 1024, size: 4096 } })
  const panel = slots.get('main').component
  panel()
  await setImmediate()
  const setup = findElement(panel(), 'EngineSetup')
  const view = setup.type(setup.props)
  assert.match(JSON.stringify(view), /版面模型.*ModelScope.*3 \/ 4.*1 KB \/ 4 KB/)
  assert.equal(findElement(view, 'progress').props.value, 3.25)
})

function elements(node, name) {
  if (!node || typeof node !== 'object') return []
  const children = Array.isArray(node) ? node : node.children || []
  return [...(node.type?.name === name || node.type === name ? [node] : []), ...children.flatMap(c=>elements(c,name))]
}

for (const mixed of [false, true]) test(`matching translations: ${mixed ? 'skip matches in a batch' : 'confirm before retranslation'}`, async t => {
  const selected = mixed ? ['one','two'] : ['one']
  const { slots, renderChild, requests } = await mount(t, true, {
    selected, docs:selected.map(id=>({id,name:id+'.pdf'})), engine:{ready:true},
    options:{from:'en',to:'zh-CN',provider:'sample',model:'auto',pages:'',mono:true},
  }, {plan:{one:'prior'}})
  const panel = slots.get('main').component
  panel(); await setImmediate()
  const child = findElement(panel(), 'Settings')
  const submit = tree => elements(tree,'button').find(b=>b.props.className==='pz-cta')
  assert(submit(renderChild(child,true)).props.disabled)
  await new Promise(resolve=>setTimeout(resolve,220))
  assert.equal(requests.find(r=>r.action==='plan').options.model,'test')
  const button = submit(renderChild(child))
  assert(!button.props.disabled)
  await button.props.onClick()
  if (!mixed) {
    assert(!requests.some(r=>r.action==='enqueue'))
    const dialog = findElement(renderChild(child),'Dialog')
    await elements(dialog,'Button').at(-1).props.onClick()
  }
  const sent = requests.find(r=>r.action==='enqueue')
  assert.deepEqual(sent.ids,mixed ? ['two'] : ['one'])
  assert.deepEqual(sent.confirmed,mixed ? undefined : {one:'prior'})
})

test('library detail lists files without rendering tasks or retranslation', async t => {
  const {slots,renderChild}=await mount(t,true,{
    detail:'one',docs:[{id:'one',name:'sample.pdf',size:20}],jobs:[{id:'prior',doc:'one',options:{}}],
  },{results:[{id:'prior',outputs:['mono','dual','glossary']}]})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'Detail')
  renderChild(child,true); await setImmediate()
  const tree=renderChild(child)
  assert.deepEqual(elements(tree,'Export').map(x=>x.props.kind),['original','mono','dual','glossary'])
  assert.equal(elements(tree,'Task').length,0)
  assert(!elements(tree,'Button').some(x=>x.props.icon==='plus'))
})

test('task groups prefer live then successful jobs; filters and cleanup respect search', async t => {
  const job = (id,doc,status) => ({id,doc,status,created:100,options:{model:'demo'},outputs:status==='done'?['dual']:[]})
  const jobs = [job('bad','a','failed'),job('live','b','running'),job('good','a','done'),job('old','b','cancelled')]
  const {slots,renderChild,requests} = await mount(t,true,{
    tab:'jobs', docs:[{id:'a',name:'alpha.pdf'},{id:'b',name:'beta.pdf'}], jobs, status:'running',
  },{clearAttempts:1})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'Tasks')
  const tree=renderChild(child,true)
  const cards=elements(tree,'Task')
  assert.deepEqual(cards.map(c=>c.props.job.id),['live','good'])
  assert.equal(cards[1].props.history[0].id,'bad')
  const card=cards[1].type(cards[1].props)
  assert.equal(elements(card,'details').length,1)
  assert.equal(elements(card,'Export')[0].props.job,'good')
  elements(tree,'button').at(-1).props.onClick()
  assert.deepEqual(elements(renderChild(child),'Task').map(c=>c.props.job.id),['bad','old'])
  elements(tree,'input')[0].props.onChange({target:{value:'ALPHA'}})
  const filtered=renderChild(child)
  assert.equal(elements(filtered,'Task').length,1)
  elements(filtered,'Button')[0].props.onClick()
  assert(!requests.some(r=>r.action==='clearAttempts'))
  const dialog=findElement(renderChild(child),'Dialog')
  await elements(dialog,'Button').at(-1).props.onClick()
  assert.deepEqual(requests.find(r=>r.action==='clearAttempts'),{ids:['bad'],confirm:true,action:'clearAttempts'})
})

test('task retranslation opens settings with original options without enqueueing', async t => {
  const options={provider:'sample',model:'test',pages:'3-5',from:'en',to:'zh-CN',dual:true,mono:false}
  const {slots,renderChild,requests}=await mount(t,true,{
    tab:'jobs',docs:[{id:'a',name:'alpha.pdf'}],jobs:[{id:'good',doc:'a',status:'done',options,outputs:['dual']}],
  })
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const [card]=elements(renderChild(findElement(panel(),'Tasks'),true),'Task')
  elements(card.type(card.props),'Button').find(b=>b.props.icon==='refresh').props.onClick()
  const {state}=findElement(panel(),'Settings').props
  assert.deepEqual(Array.from(state.selected),['a'])
  assert.equal(state.range,'custom')
  assert.equal(state.options.model,'test')
  assert.equal(state.options.mono,false)
  assert(!requests.some(r=>r.action==='enqueue'))
})

for (const commit of [false,true]) test(`library picker keeps selections across searches and ${commit?'adds once':'cancels safely'}`,async t=>{
  const docs=['one','two','three','busy','trash'].map(id=>({id,name:id+'.pdf',size:10,trash:id==='trash'}))
  const {slots,renderChild,requests}=await mount(t,true,{
    tab:'library', picking:true, selected:['one'],docs,jobs:[{doc:'busy',status:'queued'}],
  })
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'LibraryView')
  const first=renderChild(child,true)
  const cards=tree=>{const c=findElement(tree,'Cards');return elements(c.type(c.props),'button')}
  const initial=cards(first)
  assert.equal(initial.length,4)
  assert(initial[0].props.disabled && initial[0].props['aria-pressed'])
  assert(initial[3].props.disabled)
  initial[1].props.onClick()
  elements(first,'input')[0].props.onChange({target:{value:'three'}})
  const filtered=renderChild(child)
  assert.equal(cards(filtered).length,1)
  elements(filtered,'Button')[0].props.onClick()
  const confirm=renderChild(child)
  assert(cards(confirm)[0].props['aria-pressed'])
  elements(confirm,'Button')[commit?2:1].props.onClick()
  const state=findElement(panel(),'Settings').props.state
  assert.deepEqual(Array.from(state.selected),commit?['one','two','three']:['one'])
  assert(!requests.some(r=>r.action==='enqueue'))
})

test('library picker caps select-all at 100 and allows deselection at the limit',async t=>{
  const docs=Array.from({length:101},(_,i)=>({id:String(i),name:`${i}.pdf`,size:10}))
  const {slots,renderChild}=await mount(t,true,{tab:'library', picking:true,docs})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'LibraryView')
  elements(renderChild(child,true),'Button')[0].props.onClick()
  const picker=findElement(renderChild(child),'Cards').props.picker
  assert(picker.full)
  assert.equal(picker.selected.size,100)
  picker.toggle('1')
  assert.equal(findElement(renderChild(child),'Cards').props.picker.selected.size,99)
})

test('library availability labels and missing filter agree after a failed rerun', async t => {
  const docs=['one','two','three'].map(id=>({id,name:id+'.pdf',size:100}))
  const jobs=[{doc:'one',id:'retry',status:'failed'}, {doc:'one',id:'v1',status:'done'}, {doc:'two',id:'v2',status:'done'}]
  const {slots,renderChild}=await mount(t,true,{tab:'library',docs,jobs},{missingPdfs:['two']})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'LibraryView')
  renderChild(child,true); await setImmediate()
  const tree=renderChild(child)
  const cards=findElement(tree,'Cards')
  const labels=elements(cards.type(cards.props),'Badge').map(b=>b.type(b.props).children.at(-1))
  assert.deepEqual(labels,['已翻译','译文缺失','未翻译'])
  findElement(tree,'select').props.onChange({target:{value:'unavailable'}})
  assert.deepEqual(Array.from(findElement(renderChild(child),'Cards').props.items,d=>d.id),['two'])
})

for (const mixed of [false,true]) test(`busy documents retain matching history, ${mixed?'only new files submit':'no resubmission'}`, async t => {
  const selected = mixed ? ['one','two','new'] : ['one','two']
  const jobs = ['queued','running'].map((status,i)=>({doc:selected[i],status,options:{provider:'other',model:'test'}}))
  const { slots, renderChild, requests } = await mount(t,true,{
    selected, jobs, docs:selected.map(id=>({id,name:id+'.pdf',size:1024})), engine:{ready:true},
    options:{from:'en',to:'zh-CN',provider:'sample',model:'auto',pages:'',mono:true},
  },{plan:{one:'prior'}})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const child=findElement(panel(),'Settings')
  renderChild(child,true); await new Promise(resolve=>setTimeout(resolve,220))
  assert.deepEqual(requests.find(r=>r.action==='plan').ids,selected)
  const tree=renderChild(child), picker=findElement(tree,'FilePicker')
  const files=renderChild(picker,true)
  assert(elements(files,'small').some(e=>e.children.includes('test · other')))
  const view=elements(files,'button').find(b=>b.children.includes('查看译文'))
  assert(view)
  const submit=elements(tree,'button').find(b=>b.props.className==='pz-cta')
  assert.equal(submit.props.disabled,!mixed)
  if (!mixed) {
    assert(submit.children.includes('已全部加入队列'))
    view.props.onClick()
    assert.equal(findElement(panel(),'Settings').props.state.resultId,'prior')
  }
  await submit.props.onClick()
  assert.deepEqual(requests.filter(r=>r.action==='enqueue').map(r=>r.ids),mixed?[['new']]:[])
})

test('asset startup uses aggregate bytes for progress, speed and ETA', async t=>{
  const {slots}=await mount(t,true,{engine:{ready:true},status:'starting',assets:{kind:'fonts',source:'github',done:176,total:181,bytesDone:1048576,bytesTotal:4194304,rate:1048576}})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const setup=findElement(panel(),'EngineSetup'),tree=setup.type(setup.props)
  assert.match(JSON.stringify(tree),/1.0 MB \/ 4.0 MB.*1.0 MB\/s.*约剩 3 秒/)
  assert.equal(findElement(tree,'progress').props.max,4194304)
})

test('post-install asset download requires opting in before Install', async t => {
  const { slots, requests } = await mount(t,true,{engine:{ready:false,indexes:['auto']}})
  const panel=slots.get('main').component
  panel(); await setImmediate()
  const render=()=>{const setup=findElement(panel(),'EngineSetup');return setup.type(setup.props)}
  const checkbox=findElement(render(),'input')
  assert.equal(checkbox.props.checked,false)
  checkbox.props.onChange({target:{checked:true}})
  assert.equal(findElement(render(),'input').props.checked,true)
  assert(!requests.some(x=>x.action==='install'))
  await findElement(render(),'Button').props.onClick()
  assert.deepEqual(requests.find(x=>x.action==='install'),{action:'install',index:'auto',prewarm:true})
})
