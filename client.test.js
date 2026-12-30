import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

// Run the shipped factory and its mount effects without requiring a DSH install.
async function mount(t, loopback = true, status = {}) {
  const slots = new Map(), calls = [], cleanup = []
  let bundle, locale, contribution
  const code = await readFile(new URL('./client.js', import.meta.url), 'utf8')
  runInNewContext(code, { window: { __ModuleLoader__: { load: entry => { bundle = entry } } }, setTimeout, clearTimeout })
  let rendered = false
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect(fn) { if (!rendered) { rendered = true; fn() } },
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
        const { action } = JSON.parse(text)
        calls.push(action)
        return { ok: true, value: { data: action === 'models' ? [{ provider:'sample', id:'test', name:'Test' }] : { status: 'stopped', docs: [], jobs: [], ...status } } }
      } }
    },
    slots: {
      inject: (slot, register) => register(),
      register(opts, component) { slots.set(opts.name, { opts, component }) },
    },
  })
  t.after(() => cleanup.forEach(fn => fn?.()))
  return { slots, calls, contribution }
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
  if (tree?.type?.name === type) return tree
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
