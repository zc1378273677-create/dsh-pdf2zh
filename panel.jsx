// Runs in DSH's client module factory. Only use modules supplied by the shell.
const React = require('react')
const { useEffect, useState, useRef, useSyncExternalStore } = React
const { Toast } = require('@deepseek-ai/dsh-client-ui-primitives/client')
const name = 'dsh-pdf2zh'
const namespace = 'pdf2zh'
const textCodec = {
  mode: 'strict', typeSymbol: `${name}#pdf2zh/dispatch:request`,
  create: () => ({ '~standard': { version: 1, vendor: name, validate: value =>
    typeof value === 'string' ? { value } : { issues: [{ message: 'Expected text' }] } } }),
}
const contribution = {
  package: name,
  descriptors: ['ensure', 'dispatch'].map(method => ({
    id: `${name}#${namespace}/${method}`, service: namespace, namespace, method,
    invocation: { kind: 'direct' }, result: { mode: 'src-json' },
    parameters: method === 'ensure' ? [] : [{ name: 'request', wire: 'request', source: 'json', codec: textCodec }],
  })),
}
const defaults = { from: 'en', to: 'zh-CN', provider: 'openai-codex', model: 'auto', pages: '', mono: true, dual: true, glossary: true, tables: true, alternating: false, ocr: false, ignoreCache: false }
const languages = { en: 'English', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', ja: '日本語', ko: '한국어', fr: 'Français', de: 'Deutsch', es: 'Español', ru: 'Русский', it: 'Italiano', pt: 'Português', ar: 'العربية' }
const unsuccessful = j => j.status === 'failed' || j.status === 'cancelled'
const removable = j => unsuccessful(j) && !j.legacy && !j.outputs.length
const active = j => j.status === 'running' || j.status === 'queued'
const size = bytes => bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`
const date = ms => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const paths = {
  dual: 'M3 4h18v16H3zM12 4v16M6 9h3m-3 4h3m6-4h3m-3 4h3',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  logo: 'M12 6c-2-2-5-2-10-2v15c5 0 8 0 10 2 2-2 5-2 10-2V4c-5 0-8 0-10 2v15M5 10h4m-2-2v1m-1 4c1-1 2-2 2-3m-2 1 3 3m6 1 2-6 2 6m-3-2h2',
  power: 'M12 2v10m-6-7a9 9 0 1 0 12 0', settings: 'M3 6h10m4 0h4M3 18h4m4 0h10M3 12h4m4 0h10M17 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  swap: 'M3 8h17l-4-4M21 16H4l4 4', up: 'M12 15V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  down: 'M12 3v12m-5-5 5 5 5-5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  doc: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h5', arrow: 'M5 12h14m-6-6 6 6-6 6',
  x: 'M6 6l12 12M6 18 18 6', plus: 'M5 12h14M12 5v14', play: 'M6 4v16l13-8z',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
  search: 'M17 17l4 4M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', close: 'm7 10 5 5 5-5',
  external: 'M7 17 19 5M9 5h10v10', clock: 'M12 6v6l4 2M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h1m-1 7h1m-1 7h1', grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  check: 'm4 12 5 5L20 6', link: 'm9 15 6-6M11 6l2-2a5 5 0 0 1 7 7l-2 2M6 11l-2 2a5 5 0 0 0 7 7l2-2',
  refresh: 'M4 5v6h6m10 8v-6h-6M4 11a8 8 0 0 1 15-3M20 13a8 8 0 0 1-15 3',
  trash: 'M4 6h16M9 6V3h6v3M6 7l1 14h10l1-14m-8 3v7m4-7v7',
}
function Icon({ icon = 'logo', size = 16 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[icon]}/></svg>
}
function Art() {
  return <svg aria-hidden="true" width="130" height="103" viewBox="0 0 130 103" fill="none" className="pz-art">
    <path d="M3 84H127M10 76H18M111 77H120" stroke="currentColor" opacity=".35"/>
    <g transform="rotate(-12 55 55)"><rect x="29" y="13" width="56" height="70" rx="6" fill="var(--soft)" stroke="currentColor"/>
      <path d="M38 25h27m-27 6h30M38 37h20M38 43h30M38 49h26" stroke="currentColor" opacity=".55" strokeWidth="2"/></g>
    <g transform="rotate(8 76 56)"><path d="M55 12h34l14 14v53a6 6 0 0 1-6 6H55a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6Z" fill="var(--card)" stroke="currentColor" strokeWidth="1.4"/><path d="M88 12v10a5 5 0 0 0 5 5h10M60 56h31M60 63h25M60 70h29" stroke="currentColor" opacity=".65" strokeWidth="1.8"/>
      <rect x="42" y="30" width="44" height="19" rx="4" fill="#db6357"/><text x="64" y="44" fill="white" textAnchor="middle" fontFamily="sans-serif" fontWeight="700" fontSize="12">PDF</text></g>
    <path d="M14 26h10m-5-5v10M112 49h8m-4-4v8M102 6h6m-3-3v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
  </svg>
}

// Keep a lightweight snapshot across panel switches. Poll only when work is
// active, not on every DSH page, and never send an upload to the model.
function createStore(ctx, t) {
  const listeners = new Set()
  let state = { docs: [], jobs: [], selected: [], models: [], tab: 'home', status: 'stopped', idle: 15, defaultRates: { concurrency: 1, qps: 0 }, options: defaults, range: 'all' }
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
  const snapshot = () => state
  const set = patch => { state = { ...state, ...patch }; for (const fn of listeners) fn() }
  const mount = () => ctx.remote.$mount(contribution).then(() => true, () => false)
  let mounted = mount()
  let timer, noticeTimer, disposed = false, serial = Promise.resolve()
  ctx.effect(() => () => { disposed = true; clearTimeout(timer); clearTimeout(noticeTimer) })
  function notify(message, isError = false) {
    clearTimeout(noticeTimer)
    set({ notice: { message, isError } })
    noticeTimer = setTimeout(() => set({ notice: null }), isError ? 7000 : 4200)
  }
  async function call(action, args = {}) {
    if (!ctx.remote.$host.isLoopback) throw Error('denied')
    // A failed mount or a replaced service must not poison the reconnect button.
    mounted ??= mount()
    if (!await mounted) { mounted = null; throw Error('connection') }
    const api = ctx.get('remote.pdf2zh')
    const result = await api?.dispatch(JSON.stringify({ ...args, action }))
    if (!result?.ok) throw Error('connection')
    if (result.value.error) throw Error(result.value.error)
    return result.value.data
  }
  function sync() {
    serial = serial.then(async () => {
      if (disposed) return
      clearTimeout(timer)
      try {
        const next = await call('status', { revision: state.revision })
        if (disposed) return
        const previous = state.jobs.filter(active)
        const completed = next.jobs?.find(j => previous.some(p => p.id === j.id) && ['done', 'failed'].includes(j.status))
        if (state.engine?.stage && next.engine?.ready && !next.engine.error && !next.engine.health) notify(next.status === 'starting' ? t('引擎已安装，正在准备翻译资源…', 'Engine installed. Preparing assets…') : t('翻译引擎已安装，可以开始翻译了', 'Engine installed. You can now translate.'))
        // Older hosts can survive an in-place upgrade. Never keep a previous
        // ready flag when the service no longer reports its engine state.
        set({ ...next, engine: next.engine ?? null, disconnected: false, denied: false })
        if (completed) {
          const label = state.docs.find(d => d.id === completed.doc)?.name || 'PDF'
          const failed = completed.status === 'failed'
          notify(`${label} · ${failed ? t('翻译失败', 'Failed') : t('翻译完成', 'Translated')}`, failed)
        }
      } catch (error) {
        set({ disconnected: true, denied: error.message === 'denied', revision: null, engine: null })
      }
      if (!disposed && (state.engine?.stage || state.engine?.health === 'checking' || state.jobs.some(active) || ['starting', 'running', 'ready'].includes(state.status))) {
        timer = setTimeout(sync, state.disconnected || state.status === 'ready' ? 5000 : 950)
      }
    })
    return serial
  }
  async function run(action, args) {
    const data = await call(action, args)
    await sync()
    return data
  }
  async function upload(files) {
    if (state.uploading) return
    let duplicate = 0, failed = 0
    for (const file of files) {
      try {
        if (disposed) return
        set({ uploading: { name: file.name, percent: 0 } })
        const id = await call('begin', { name: file.name, size: file.size })
        for (let offset = 0; offset < file.size;) {
          if (disposed) return
          const part = new Uint8Array(await file.slice(offset, offset + 192 * 1024).arrayBuffer())
          let binary = ''
          for (let i = 0; i < part.length; i += 8192) binary += String.fromCharCode(...part.subarray(i, i + 8192))
          const result = await call('append', { id, offset, data: btoa(binary) })
          offset += part.length
          set({ uploading: { name: file.name, percent: Math.round(offset / file.size * 100) } })
          if (result) {
            set({ selected: [...new Set([...state.selected, result.id])] })
            if (result.duplicate) duplicate++
          }
        }
      } catch { failed++ }
    }
    await sync()
    set({ uploading: null })
    if (failed) notify(t(`${failed} 个文件导入失败，请选择 100 MB 以内的 PDF`, `${failed} failed. Select a PDF up to 100 MB.`), true)
    else if (duplicate) notify(t(`已复用文库中的 ${duplicate} 份原文`, `Reused ${duplicate} original files from the library`))
  }
  async function loadModels() {
    if (state.loadingModels) return
    set({ loadingModels: true })
    try { set({ models: await call('models') }) }
    catch { set({ models: [] }) }
    finally { set({ loadingModels: false }) }
  }
  async function legacy() {
    if (state.opening) return
    set({ opening: true })
    try {
      const result = await call('legacy')
      if (result === 'busy') throw Error('port')
      if (result !== 'ready') throw Error(result)
    } finally { set({ opening: false }) }
  }
  return { subscribe, snapshot, set, notify, call, run, upload, sync, legacy, loadModels }
}

// Links are fetched in the client under the shell's origin policy. Do not
// expose a host-side URL fetcher, forward cookies or buffer an unbounded body.
async function fetchPdf(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw Error()
    const response = await fetch(url, {credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', signal:AbortSignal.timeout(60000)})
    const limit = 100 * 1024 * 1024
    if (!response.ok || !response.body || Number(response.headers.get('Content-Length'))>limit) throw Error()
    const chunks = []
    const reader = response.body.getReader()
    let bytes = 0
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > limit) { await reader.cancel(); throw Error() }
      chunks.push(value)
    }
    const stem = decodeURIComponent(url.pathname.split('/').pop() || 'Document').replace(/\.pdf$/i,'')
    return new File(chunks, stem+'.pdf', {type:'application/pdf'})
  } catch { throw Error('link') }
}

function apply(ctx) {
  ctx.effect(() => ctx.locale.register(namespace, { zh: { label: 'PDF 翻译' }, en: { label: 'Translate PDF' } }))
  const label = ctx.locale.bind(namespace)
  const t = (zh, en) => label('label') === 'PDF 翻译' ? zh : en
  const store = createStore(ctx, t)
  const { set, run, notify } = store
  const useStore = () => useSyncExternalStore(store.subscribe, store.snapshot)
  const errors = () => ({
    link: t('无法读取该直链，请先下载 PDF 再上传', 'Could not access this link. Download and select the PDF instead.'),
    connection: t('无法连接插件，请重新启用 dsh-pdf2zh', 'Plugin unavailable. Re-enable dsh-pdf2zh.'),
    provider: t('请检查 DSH 中的模型、提供商登录和额度', 'Check your DSH model, provider account and quota.'),
    rates: t('并发数和每秒请求上限应在 1–32 之间', 'Concurrency and QPS must be between 1 and 32.'),
    browser: t('无法启动默认浏览器，请打开 http://127.0.0.1:7860/', 'Open http://127.0.0.1:7860/ in your browser.'),
    missing: t('请先在 PDF 翻译面板安装翻译引擎', 'Install the engine in the Translate PDF panel first.'),
    denied: t('仅限本机 DSH 所有者使用', 'Local DSH owner only.'),
    pages: t('请检查页码，例如 1-3,5，且不要超过文档页数', 'Check page numbers and ranges, e.g. 1-3,5.'),
    languages: t('请选择不同的源语言和目标语言', 'Select two different languages.'),
    format: t('至少选择一种 PDF 格式', 'Choose at least one PDF format.'),
    engineBusy: t('请先停止翻译服务并退出旧版 WebUI。如仍被占用，请重启 DSH。', 'Stop the translation service and legacy WebUI first. Restart DSH if still busy.'),
    existing: t('已有相同配置的译文，请在开始翻译页查看或确认重译。','Matching translation found. Review or confirm retranslation on the Translate tab.'),
    busy: t('任务正在进行，请先完成或取消任务', 'Finish or cancel pending tasks first.'),
    pdf: t('PDF 受密码保护或文件损坏', 'Encrypted or unreadable PDF.'),
    interrupted: t('上次退出时中断，可手动重试', 'Interrupted on exit. Retry manually.'),
    scan: t('检测到扫描件，请在高级设置开启扫描件兼容', 'Try scan compatibility in advanced settings.'),
    translation: t('翻译未完成，请检查文档和模型后重试', 'Check the document and model, then retry.'),
    startup: t('启动失败，请检查 Python 环境、网络与模型资源', 'Check Python, network and model assets.'),
    startupImport: t('引擎模块加载失败，请检查 Python 及其依赖。', 'Engine imports failed. Check Python and its dependencies.'),
    startupAssets: t('字体或版面模型初始化失败，请检查网络和资源缓存。', 'Font or layout model initialization failed. Check connectivity and cached assets.'),
    startupCache: t('启动时无法访问缓存或数据库，请检查当前用户的写入权限。', 'Cannot access the cache or database. Check write permissions.'),
    startupNetwork: t('引擎启动时网络连接失败或超时，请检查网络后重试。', 'Connection failed or timed out during startup. Check the network and retry.'),
    worker: t('翻译进程意外退出，请检查可用内存后重试', 'Worker exited. Check available memory.'),
    missingDoc: t('未找到文档或对应文件', 'File or version not found.'),
    port: t('7860 端口已被其他服务占用', 'Port 7860 is already in use.'),
    warming: t('旧版服务正在准备资源，请稍后重试', 'Legacy service is warming up.'),
    permissions: t('请检查本地文库或下载目录的权限', 'Check library and Downloads permissions.'),
    picker: t('无法打开文件夹选择器。请使用本机 DSH，Linux 需安装 Zenity 或 KDialog 后重启 DSH。', 'No native folder picker. Use local DSH. On Linux, install Zenity or KDialog and restart DSH.'),
    exportDir: t('导出目录不可用。请在「服务设置」中选择文库外可写的本机文件夹，或恢复默认。', 'Export folder unavailable. In Service settings, choose a writable local folder outside the library or restore the default.'),
    operation: t('操作未完成，请检查文件和可用空间', 'Operation failed. Check files and available storage.'),
  })
  const problem = code => errors()[code] || errors().operation
  const perform = async fn => { try { await fn() } catch (error) { notify(problem(error.message), true) } }
  const tabs = () => ({ home: t('开始翻译', 'Translate'), library: t('我的文库', 'Library'), jobs: t('翻译任务', 'Tasks') })
  const states = () => ({ stopped: t('未启动', 'Stopped'), starting: t('正在启动', 'Starting'), ready: t('服务就绪', 'Ready'), running: t('翻译中', 'Translating'), failed: t('失败', 'Failed'), done: t('已完成', 'Completed'), queued: t('等待中', 'Queued'), cancelled: t('已取消', 'Cancelled'), translated: t('已翻译', 'Translated'), unavailable: t('译文缺失', 'PDF missing'), empty: t('未翻译', 'Untranslated') })
  const outputs = () => ({ dual: t('双语 PDF', 'Bilingual PDF'), mono: t('单语 PDF', 'Translated PDF'), glossary: t('术语表 CSV', 'Glossary CSV'), original: t('原文 PDF', 'Original PDF') })
  function Button({ icon, title, children, className = '', ...props }) {
    return <button type="button" title={title} aria-label={title} className={'pz-btn '+className} {...props}>{icon && <Icon icon={icon}/>}{children}</button>
  }
  function Badge({ status }) { return <span className={'pz-badge '+status}><i/>{states()[status]}</span> }
  function Dialog({ title, close, children }) {
    const ref = useRef(null)
    useEffect(() => { const el = ref.current; el.showModal(); return () => el.close() }, [])
    return <dialog ref={ref} className="pz-modal" onCancel={e => { e.preventDefault(); close() }} aria-label={title}>
      <div className="pz-row"><strong className="pz-elide" title={title}>{title}</strong><Button className="ghost" icon="x" title={t('关闭','Close')} onClick={close}/></div>{children}<Notice/>
    </dialog>
  }
  function EngineSetup({ state: s }) {
    const { engine } = s
    if (engine?.ready && s.status === 'starting' && s.assets) {
      const { kind, source, done, total, received, size: length, bytesDone, bytesTotal, rate } = s.assets
      const label = { fonts: t('字体', 'fonts'), cmap: t('字符映射', 'CMaps'), models: t('版面模型', 'layout model') }[kind]
      const host = { modelscope: 'ModelScope', 'hf-mirror': 'HF Mirror', github: 'GitHub', huggingface: 'Hugging Face' }[source]
      const title = kind === 'verify' ? t('正在验证资源…', 'Verifying assets…')
        : host ? t(`正在下载${label} · ${host}`, `Downloading ${label} · ${host}`) : t('正在检测资源下载源…', 'Checking asset mirrors…')
      const seconds = bytesTotal && rate ? Math.ceil((bytesTotal - bytesDone) / rate) : 0
      const remaining = seconds >= 60 ? t(`约剩 ${Math.ceil(seconds/60)} 分钟`, `~${Math.ceil(seconds/60)} min left`) : t(`约剩 ${seconds} 秒`, `~${seconds}s left`)
      const bytes = bytesDone !== undefined ? ` · ${size(bytesDone)}${bytesTotal ? ` / ${size(bytesTotal)}` : ''}` : received ? ` · ${size(received)}${length ? ` / ${size(length)}` : ''}` : ''
      return <div className="pz-msg pz-row pz-engine"><div className="pz-grow" role="status">
        <strong>{title}</strong>
        <progress aria-label={title} value={bytesTotal ? bytesDone : done + (length ? received / length : 0)} max={bytesTotal || total}/>
        <small>{t(`已完成 ${done} / ${total} 个资源`, `Assets ready: ${done} / ${total}`)}{bytes}{rate && done < total ? ` · ${size(rate)}/s` : ''}{seconds && done < total ? ` · ${remaining}` : ''}</small>
      </div></div>
    }
    const refresh = () => { store.sync(); store.loadModels() }
    if (!engine || engine.ready) {
      const checking = engine === undefined
      const health = {
        checking: t('正在检查 Python 和翻译模块…', 'Checking Python and translation modules…'),
        ok: t('Python 和翻译模块加载正常。未测试模型连接。', 'Python and translation modules loaded. Model connection not tested.'),
        python: t('无法启动引擎的 Python。请检查解释器路径和执行权限。', 'Cannot start engine Python. Check its path and permissions.'),
        imports: t('引擎自检失败。请检查 Python 及依赖，或按 README 备份后重装引擎。', 'Engine check failed. Check Python and dependencies, or follow the README to back up and reinstall the engine.'),
        timeout: t('自检超过 30 秒，请稍后重试。', 'Check timed out after 30 seconds. Try again later.'),
      }[engine?.health]
      const label = engine?.ready ? t('翻译引擎已安装', 'Translation engine installed')
        : checking ? t('正在检查翻译引擎…', 'Checking translation engine…')
        : s.disconnected ? problem(s.denied ? 'denied' : 'connection')
        : t('后台未返回翻译引擎状态', 'Engine status unavailable')
      return <div className="pz-msg pz-row pz-wrap pz-engine">
        <div className="pz-grow" role="status"><strong>{label}</strong>
          {health && <small>{health}</small>}
          {!checking && !engine?.ready && !s.denied && <small>{t('升级后请从系统托盘完全退出 DSH，再重新打开「PDF 翻译」安装翻译引擎。', 'After updating, quit DSH completely from the system tray, then reopen Translate PDF to install the engine.')}</small>}
        </div>
        {engine?.ready && <Button disabled={engine.health === 'checking'} onClick={()=>perform(()=>run('checkEngine'))}>{t('引擎自检','Check engine')}</Button>}
        <Button icon="refresh" onClick={refresh}>{s.disconnected ? t('重新连接','Reconnect') : t('重新检测','Check again')}</Button>
      </div>
    }
    const { stage, error } = engine
    const indexes = {
      default: t('宿主默认', 'Host default'), auto: t('自动选择', 'Automatic'), pypi: t('PyPI 官方', 'PyPI'),
      huawei: t('华为云', 'Huawei Cloud'), tuna: t('清华大学', 'Tsinghua (TUNA)'),
      ustc: t('中国科大', 'USTC'), aliyun: t('阿里云', 'Aliyun'),
    }
    const index = engine.indexes?.includes(s.installIndex) ? s.installIndex : engine.indexes?.[0]
    const { phase, name, done, total, count } = (stage === 'packages' && engine.progress) || {}
    const percent = total ? Math.floor(100 * done / total) : undefined
    const steps = {
      python: t('正在查找 Python…', 'Looking for Python…'),
      directory: t('正在准备安装目录…', 'Preparing the installation directory…'),
      bundle: t('正在校验内置引擎包…', 'Checking the bundled engine…'),
      venv: t('正在创建独立 Python 环境…', 'Creating a private Python environment…'),
      probe: t('正在检测依赖下载源…', 'Checking package mirrors…'),
      packages: t('正在准备 PDFMathTranslate 和依赖…', 'Preparing PDFMathTranslate and dependencies…'),
      resolve: t('正在解析依赖', 'Resolving dependencies'),
      download: t('正在下载', 'Downloading'),
      cached: t('正在读取缓存', 'Using cached package'),
      install: t('正在安装 PDFMathTranslate 和依赖', 'Installing PDFMathTranslate and dependencies'),
      verify: t('正在验证翻译引擎…', 'Verifying the engine…'),
    }
    const title = steps[phase] || steps[stage]
    let detail
    if (stage === 'probe') detail = t('正在检查可用版本和下载速度，最多约 6 秒。', 'Checking package availability and download speed for up to 6 seconds.')
    if (phase === 'resolve') detail = t(`已识别 ${count} 个包`, `Packages found: ${count}`)
    if (phase === 'download' && done !== undefined) {
      detail = total ? t(`当前文件：${size(done)} / ${size(total)}`, `Current file: ${size(done)} / ${size(total)}`)
        : t(`当前文件已下载 ${size(done)}`, `Current file: ${size(done)} downloaded`)
    }
    if (phase === 'install' && total) detail = t(`已安装 ${done} / ${total} 个包`, `Packages installed: ${done} / ${total}`)
    if (stage === 'packages' && phase !== 'install' && indexes[engine.index]) {
      const source = indexes[engine.index]
      detail = detail ? `${detail} · ${source}` : t(`下载源：${source} · 请保持 DSH 运行`, `Package index: ${source} · Keep DSH running`)
    }
    detail ??= t('请保持 DSH 运行，期间仍可使用文库。', 'Keep DSH running. You can still use the library.')
    const failures = {
      python: t('DSH 未找到可用的 Python。请确认 DSH 的 PATH 包含 Python 3.10–3.13 的目录，然后重启 DSH。', 'No usable Python found. Add Python 3.10–3.13 to the DSH host’s PATH and restart DSH.'),
      pythonVersion: t('检测到的 Python 版本或架构不受支持。请安装 Python 3.10–3.13（Windows 需 64 位）并重启 DSH。', 'Unsupported Python version or architecture. Install Python 3.10–3.13 (64-bit on Windows) and restart DSH.'),
      venvModule: t('Python 无法加载 venv 模块，请安装与当前 Python 版本匹配的 venv 组件。', 'Python cannot load venv. Install the matching venv package for this Python version.'),
      ensurepip: t('Python 无法通过 ensurepip 初始化 pip。请检查 venv 组件及自带的 pip 安装包。若使用私有 Python，请让 DSH 直接使用其 bin 目录。', 'Python could not bootstrap pip with ensurepip. Check venv and its bundled pip wheel. For a private Python, put its bin directory directly on the DSH host’s PATH.'),
      venvPython: t('独立环境中的 Python 无法读取安装路径。请检查 Python 标准库，或改用完整的 Python 3.12。', 'The private Python could not report its installation path. Check the standard library or use a complete Python 3.12 installation.'),
      venvPip: t('独立环境已创建，但无法运行 pip。请修复 Python 自带的 pip 或改用完整的 Python 3.12。', 'The private environment was created but pip failed to run. Repair the bundled pip or use a complete Python 3.12 installation.'),
      directory: t('请检查安装目录权限，并确保没有其他安装正在运行。', 'Check directory permissions and make sure no other install is running.'),
      bundle: t('内置引擎包缺失或损坏，请从发布页重新安装插件。切换下载源无法修复此问题。', 'The bundled engine is missing or damaged. Reinstall the plugin from Releases. Changing the package index will not fix this.'),
      venv: t('无法创建独立环境。请检查磁盘空间，或修复 Python 的 venv 和 ensurepip（含 pip 安装包）。', 'Check free space or repair Python’s venv and ensurepip, including its bundled pip wheel.'),
      pythonSsl: t('Python 无法加载 SSL，请修复 Python 或安装完整的 Python 3.12。', 'Python cannot load SSL. Repair Python or install a complete Python 3.12.'),
      pythonSqlite: t('Python 缺少可用的 SQLite，请修复 Python 或安装完整的 Python 3.12。', 'Python cannot load SQLite. Repair Python or install Python 3.12.'),
      timeout: t('下载超时，请切换下载源后重试。', 'Download timed out. Try a different package index.'),
      forbidden: t('下载源拒绝访问（HTTP 403），请切换下载源。', 'Access denied (HTTP 403). Choose another package index.'),
      certificate: t('下载源证书验证失败，请检查系统时间、代理和受信任的证书。', 'Certificate verification failed. Check the clock, proxy and trusted certificates.'),
      network: t('无法连接下载源，请检查网络或切换下载源。', 'Cannot reach the package index. Check the network or change index.'),
      wheel: t('找不到匹配的预编译包，请切换下载源或使用 Python 3.12。', 'No matching wheel. Try another index or Python 3.12.'),
      disk: t('磁盘空间不足，请清理空间后重试。', 'Not enough disk space. Free some space and retry.'),
      permissions: t('无法写入安装目录或缓存，请检查文件夹权限。', 'Cannot write to the installation directory or cache. Check permissions.'),
      packages: t('请检查网络和磁盘空间，或切换下载源后重试。若缺少预编译包，请改用 Python 3.12。', 'Check your connection and free space, or try another package index. Use Python 3.12 if wheels are unavailable.'),
      verify: t('引擎验证失败，请检查 Python 依赖后重试。', 'Engine verification failed. Check Python dependencies and retry.'),
    }
    return <div className="pz-msg pz-row pz-wrap pz-engine">
      <div className="pz-grow" role="status">
        {stage ? <>
          <div className="pz-row"><strong>{title}{name && ` · ${name}`}</strong>
            {percent !== undefined && <b>{percent}%</b>}
          </div>
          <progress aria-label={name ? `${title} · ${name}` : title} aria-valuetext={detail} max={total || undefined} value={total ? done : undefined}/>
          <small>{detail}</small>
        </> : <>
          <strong>{error ? t('翻译引擎安装失败', 'Engine installation failed') : t('首次翻译前需要安装本地引擎', 'Set up the local engine before translating')}</strong>
          <small>{t('已内置引擎包，无需 Git。需要 Python 3.10–3.13，Windows 优先使用 DSH 自带的 Python。自动选择会在安装前检测下载源。', 'Engine bundled. No Git required. Requires Python 3.10–3.13. Windows checks DSH’s Python first. Automatic tests package mirrors before downloading dependencies.')}</small>
          <label className="pz-check"><input type="checkbox" checked={!!s.prewarm} onChange={e=>set({prewarm:e.target.checked})}/>
            {t('安装后启动服务并预下载资源（约 337 MB）。不勾选则首次启动时下载。', 'Start the service after installation to fetch assets (~337 MB). Otherwise downloaded on first start.')}</label>
        </>}
        {error && <small className="pz-warn">{failures[error] || problem('operation')}</small>}
      </div>
      {stage ? <Button onClick={()=>perform(()=>run('cancelInstall'))}>{t('取消安装','Cancel install')}</Button>
        : <div className="pz-inline pz-wrap">
          {index && <label className="pz-inline">{t('下载源', 'Package index')}
            <select value={index} onChange={e => set({ installIndex: e.target.value })}>
              {engine.indexes.map(key => <option key={key} value={key}>{indexes[key]}</option>)}
            </select>
          </label>}
          <Button className="pz-install" icon={error ? 'refresh':'down'} onClick={()=>perform(()=>run('install', { index, prewarm: s.prewarm || undefined }))}>{error ? t('重试安装','Retry install') : t('安装翻译引擎','Install engine')}</Button>
        </div>}
    </div>
  }
  function ExportDirectory() {
    const [folder, update] = useState()
    const [busy, working] = useState(false)
    useEffect(() => {
      let mounted = true
      store.call('exportDirectory').then(value => { if (mounted) update(value) }, () => { if (mounted) update(null) })
      return () => { mounted = false }
    }, [])
    const change = mode => perform(async () => {
      working(true)
      try {
        const next = await store.call('exportDirectory', { mode })
        if (!next) return
        update(next)
        notify(next.custom ? t('已更新导出目录', 'Export folder updated') : t('已恢复默认导出目录', 'Default export folder restored'))
      } finally { working(false) }
    })
    return <div className="pz-destination">
      <strong>{t('译文和术语表导出目录', 'Translation and glossary export folder')}</strong>
      <small className="pz-path" role="status">{folder?.path || (folder === null ? t('请完全退出并重启 DSH 后重试。', 'Quit and restart DSH, then try again.') : t('正在读取…', 'Loading…'))}</small>
      <div className="pz-inline pz-wrap">
        <Button icon="folder" disabled={!folder || busy} onClick={()=>change('choose')}>{busy ? t('请选择文件夹…','Selecting…') : t('选择文件夹','Choose folder')}</Button>
        <Button className="ghost" disabled={!folder?.custom || busy} onClick={()=>change('reset')}>{t('恢复默认','Restore default')}</Button>
      </div>
    </div>
  }
  function RepairEngine({ state: s }) {
    const [confirm, setConfirm] = useState(false)
    const busy = !['stopped', 'failed'].includes(s.status) || s.jobs.some(active)
    return <div className="pz-msg pz-warn">
      {s.engine.error && <p>{t('修复未完成，请检查基础 Python、安装包和目录权限。', 'Repair did not complete. Check Python, the plugin bundle and folder permissions.')}</p>}
      {busy ? problem('engineBusy') : confirm ? <>
        <p>{t('将备份旧环境并重新下载依赖。请先退出旧版 WebUI，并预留至少 3 GB。取消或失败后可重试，备份需手动恢复。', 'Backs up the old environment and downloads dependencies again. Close legacy WebUI and allow at least 3 GB. If interrupted, retry or restore the backup manually.')}</p>
        <Button onClick={()=>perform(()=>run('repairEngine', { confirm: true }))}>{t('确认备份并重装', 'Back up and reinstall')}</Button>
        <Button onClick={()=>setConfirm(false)}>{t('取消','Cancel')}</Button>
      </> : <Button onClick={()=>setConfirm(true)}>{t('修复引擎','Repair engine')}</Button>}
    </div>
  }
  function Service({ state: s }) {
    const [open, toggle] = useState(false)
    const off = ['stopped','failed'].includes(s.status)
    const busy = !s.engine?.ready || s.jobs.some(active)
    const control = action => perform(async () => { await run(action); toggle(false) })
    return <div className="pz-inline">
      <Badge status={s.status}/>
      <Button icon="power" disabled={busy || s.disconnected} onClick={() => control(off ? 'start':'stop')}>{off ? t('启动服务','Start') : t('停止','Stop')}</Button>
      <Button icon="settings" className="ghost" title={t('服务设置','Service settings')} onClick={() => toggle(true)}/>
      {open && <Dialog title={t('翻译服务','Translation service')} close={() => toggle(false)}>
        <div className="pz-row"><Badge status={s.status}/><Button icon="refresh" disabled={busy || s.disconnected} onClick={() => control('restart')}>{t('重新启动','Restart')}</Button></div>
        <EngineSetup state={s}/>
        {s.engine?.canRepair && <RepairEngine state={s}/> }
        <ExportDirectory/>
        <label className="pz-row">{t('空闲后自动停止','Stop when idle')}<select value={s.idle} onChange={e => perform(() => run('idle', { minutes: Number(e.target.value) }))}>
          {[5,15,30,60,0].map(v => <option key={v} value={v}>{v ? `${v} ${t('分钟','min')}` : t('从不','Never')}</option>)}
        </select></label>
        <p>{t('查看文库、上传或导出不需要启动翻译服务。点击翻译后自动启动，首次使用可能需要下载模型。','The worker starts on demand. Browsing, uploading and exporting work offline. First launch may download assets.')}</p>
        <Button icon="external" disabled={s.opening} onClick={()=>perform(async()=>{ await store.legacy(); toggle(false) })}>{s.opening ? t('正在启动…','Opening…') : t('用默认浏览器打开旧版 WebUI','Open legacy WebUI in default browser')}</Button>
      </Dialog>}
    </div>
  }
  function FilePicker({ state: s, matches, view, busy }) {
    const file = useRef(null)
    const [drag, setDrag] = useState(false)
    const docs = s.docs.filter(d => s.selected.includes(d.id) && !d.trash)
    const [link, setLink] = useState(null)
    const [fetching, fetchState] = useState(false)
    const addLink = () => perform(async () => {
      fetchState(true)
      try {
        const file = await fetchPdf(link)
        setLink(null)
        await store.upload([file])
      } finally { fetchState(false) }
    })
    const pick = files => { if (files.length && !s.uploading) perform(() => store.upload(Array.from(files))) }
    return <section className="pz-source">
      <div className="pz-row"><h3>{t('待翻译文件','Source files')}{docs.length ? ` · ${docs.length}`:''}</h3><Button className="ghost" icon="folder" disabled={!!s.uploading} onClick={() => set({ tab: 'library', picking: true })}>{t('从文库选择','Choose from library')}</Button></div>
      <input type="file" hidden accept=".pdf,application/pdf" multiple ref={file} onChange={e => { pick(e.target.files); e.target.value='' }}/>
      <div className={'pz-drop'+(drag?' over':'')+(docs.length?' compact':'')} onDragOver={e => {e.preventDefault();setDrag(true)}} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); e.stopPropagation();setDrag(false);pick(e.dataTransfer.files) }}>
        {!docs.length && <Art/>}
        {s.uploading ? <><b className="pz-elide">{s.uploading.name}</b><progress max="100" value={s.uploading.percent}/></> : <>
          {!docs.length && <><strong>{t('拖入 PDF 文件','Drop PDF files here')}</strong><span>{t('支持批量导入，单个文件不超过 100 MB','Multiple PDFs · 100 MB per file')}</span></>}
          <div className="pz-inline"><Button icon={docs.length?'plus':'up'} onClick={() => file.current.click()}>{docs.length?t('继续添加','Add files'):t('选择文件','Select PDFs')}</Button>
            <Button icon="link" onClick={()=>setLink('')}>{t('输入链接','From URL')}</Button></div>
        </>}
      </div>
      {link!==null && <Dialog title={t('从 HTTPS 链接导入','Import from HTTPS URL')} close={()=>setLink(null)}>
        <input type="url" aria-label="PDF URL" value={link} onChange={e=>setLink(e.target.value)} placeholder="https://…/paper.pdf"/>
        <small>{t('仅支持可跨域读取的 PDF 直链。若链接受限，请先下载再选择文件。','Only direct, CORS-enabled PDF links. For restricted links, download the file first.')}</small>
        <Button disabled={!link.trim() || fetching} onClick={addLink}>{fetching?t('读取中…','Loading…'):t('添加文档','Add file')}</Button>
      </Dialog>}
      {docs.length > 0 && <div className="pz-selected">{docs.map(d => <div className="pz-row" key={d.id}>
        <span className="pz-pdf">PDF</span><div className="pz-grow"><div className="pz-elide" title={d.name}>{d.name}</div><small>{size(d.size)}</small>
          {busy.has(d.id) && <small>{states()[busy.get(d.id).status]} · {route(busy.get(d.id).options)}</small>}
          {matches[d.id] && <div className="pz-match" role="status"><Icon icon="check" size={14}/>{t('已有相同配置的译文','Matching translation available')}
            <button onClick={()=>view(d.id)}>{t('查看译文','View translation')}</button></div>}
        </div>
        <Button icon="x" className="ghost" disabled={!!s.uploading} title={t('从本次移除','Remove')} onClick={() => set({ selected: s.selected.filter(id => id!==d.id) })}/></div>)}</div>}
      <small>{t('文件保存在本机文库。开始翻译后才向所选模型发送待译文本。','Files stay in your local library. Only translation sends text to the selected model.')}</small>
    </section>
  }
  function ModelPicker({ state: s, change }) {
    const [open, toggle] = useState(false)
    const [query, search] = useState('')
    const [cursor, highlight] = useState(-1)
    const ref = useRef(null)
    const trigger = useRef(null)
    const o = s.options
    const matches = m => m.provider === o.provider && m.id === o.model
    const auto = { provider: 'openai-codex', id: 'auto', name: t('自动选择','Auto') }
    const entries = []
    for (const model of s.models) {
      if (model.provider === auto.provider && entries.at(-1)?.provider !== auto.provider) entries.push(auto)
      entries.push(model)
    }
    const selected = entries.find(matches)
    const filter = query.toLowerCase().trim()
    const results = entries.filter(m => `${m.provider} ${m.name} ${m.id}`.toLowerCase().includes(filter))
    const current = cursor >= 0 && cursor < results.length ? cursor : Math.max(0, results.findIndex(matches))
    useEffect(() => {
      if (!open) return
      const node = ref.current
      const outside = event => { if (!node.contains(event.target)) toggle(false) }
      document.addEventListener('pointerdown', outside)
      node.querySelector('input').focus({ preventScroll: true })
      store.loadModels()
      return () => document.removeEventListener('pointerdown', outside)
    }, [open])
    useEffect(() => {
      if (open) ref.current.querySelector('.pz-cursor')?.scrollIntoView({block:'nearest'})
    }, [open, current, query])
    const choose = m => {
      if (m) change({ provider: m.provider, model: m.id })
      toggle(false)
      trigger.current.focus({ preventScroll:true })
    }
    const keydown = e => {
      if (e.key === 'Escape') choose(null)
      else if (e.key === 'Enter' && !e.nativeEvent.isComposing) choose(results[current])
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        highlight((current + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % (results.length || 1))
      } else return
      e.preventDefault(); e.stopPropagation()
    }
    return <div className="pz-row"><span>{t('翻译模型','Model')}</span>
      <div className="pz-model" ref={ref} onBlur={e=>{ if(!e.currentTarget.contains(e.relatedTarget)) toggle(false) }}>
        <button className="pz-model-trigger" ref={trigger} aria-label={t('翻译模型','Model')} aria-haspopup="listbox" aria-expanded={open}
          title={selected ? `${selected.provider} · ${selected.id}` : undefined}
          onClick={()=>{ search(''); highlight(-1); toggle(!open) }}>
          <span className="pz-elide">{selected ? <>{selected.name} <span>· {selected.provider}</span></> : t('选择 DSH 模型','Select DSH model')}</span><Icon icon="close"/>
        </button>
        {open && <div className="pz-model-pop" onKeyDown={keydown}>
          <div className="pz-model-search"><Icon icon="search"/><input type="text" role="combobox" aria-label={t('搜索模型','Search models')} aria-controls="pz-catalog" aria-expanded="true" aria-activedescendant={results.length?`pz-option-${current}`:undefined}
            placeholder={t('搜索模型或提供商…','Search models or providers…')} value={query} onChange={e=>{search(e.target.value);highlight(0)}}/></div>
          <div className="pz-model-list" role="listbox" id="pz-catalog">
            {results.map((m,i) => <React.Fragment key={JSON.stringify([m.provider,m.id])}>
              {m.provider !== results[i-1]?.provider && <small className="pz-group">{m.provider}</small>}
              <button type="button" id={`pz-option-${i}`} role="option" tabIndex={-1} aria-selected={matches(m)} title={m.id}
                className={current===i?'pz-cursor':''} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(m)}>
                <span className="pz-elide">{m.name}</span>{matches(m) && <Icon icon="check"/>}
              </button>
            </React.Fragment>)}
            {!results.length && <small className="pz-group">{s.loadingModels?t('正在加载…','Loading…'):filter?t('未找到模型','No matches'):problem('provider')}</small>}
          </div>
        </div>}
      </div>
    </div>
  }
  function RateSettings({ defaults, options, change }) {
    const { concurrency, qps } = options
    const [saving, save] = useState(false)
    const follow = t('跟随并发','Match concurrency')
    const choices = Array.from({length:32}, (_,i)=><option key={i+1} value={i+1}>{i+1}</option>)
    const changed = defaults.concurrency !== concurrency || defaults.qps !== qps
    const persist = () => perform(async () => {
      save(true)
      try {
        await run('defaultRates', { concurrency, qps })
        notify(t('已保存默认并发和请求速率','Concurrency and request rate defaults saved'))
      } finally { save(false) }
    })
    return <div className="pz-rates">
      <div className="pz-rate-fields">
        <label>{t('并发数','Concurrency')}<select value={concurrency} onChange={e=>change({concurrency:Number(e.target.value)})}>{choices}</select></label>
        <label>{t('每秒请求上限 (QPS)','Requests/sec (QPS)')}<select value={qps} onChange={e=>change({qps:Number(e.target.value)})}><option value={0}>{follow}</option>{choices}</select></label>
      </div>
      <small>{t('控制单篇内正文和术语提取的并发。多篇仍依次翻译，遇到限流请调低。','Applies to text and terminology within one PDF. Files still run in order. Lower these values if rate limited.')}</small>
      <div className="pz-row"><small>{t('默认并发','Default')} {defaults.concurrency} · QPS {defaults.qps || follow}</small>
        <Button disabled={!changed || saving} onClick={persist}>{t('设为默认','Set as default')}</Button>
      </div>
    </div>
  }
  const route = o => `${o.modelName || o.model} · ${o.provider || 'openai-codex'}`
  function Settings({ state: s }) {
    const o = { ...s.defaultRates, ...s.options }
    const change = fields => set({ options: { ...s.options, ...fields } })
    const model = s.models.find(m=>m.provider===o.provider && (m.id===o.model || o.model==='auto'))
    const hasModel = !!model
    const [sending, send] = useState(false)
    const [confirm, ask] = useState(false)
    const checked = (key, title) => <label key={key} className="pz-check"><input type="checkbox" checked={o[key]} onChange={e => change({ [key]: e.target.checked })}/>{title}</label>
    const language = key => <select aria-label={key === 'from'?t('源语言','Source language'):t('目标语言','Target language')} value={o[key]} onChange={e => change({ [key]: e.target.value })}>{Object.keys(languages).map(code => <option key={code} value={code}>{languages[code]}</option>)}</select>
    const [preview, update] = useState(null)
    const [include, toggle] = useState(null)
    // Check history even for busy documents, but never enqueue them twice.
    const busy = new Map(s.jobs.filter(active).map(j => [j.doc, j]))
    const ids = s.selected.filter(id => !busy.has(id))
    const queued = s.selected.length - ids.length
    const allBusy = queued > 0 && !ids.length
    const options = { ...o, model: model?.id }
    const key = JSON.stringify([s.selected, ids, options, s.revision, s.range])
    const checking = s.selected.length > 0 && hasModel && (o.mono || o.dual) && o.from !== o.to && !s.uploading
    useEffect(() => {
      ask(false); toggle(null); update(null)
      if (!checking) return
      let live = true
      const timer = setTimeout(async () => {
        try {
          const matches = {}
          for (let i=0; live && i<s.selected.length; i+=100) {
            Object.assign(matches, await store.call('plan', { ids:s.selected.slice(i,i+100), options }))
          }
          if (live) update({key, matches})
        } catch (error) { if (live) update({key, error:error.message}) }
      }, 180)
      return () => { live = false; clearTimeout(timer) }
    }, [key, checking])
    const plan = preview?.key === key ? preview : null
    const matches = plan?.matches || {}
    const found = ids.filter(id => matches[id])
    const all = found.length > 0 && found.length === ids.length
    const repeat = all || include === key
    const targets = ids.filter(id => repeat || !matches[id])
    const view = id => { ask(false); set({detail:id, resultId:matches[id], saved:null}) }
    const queue = () => perform(async () => {
      if (!plan?.matches || sending || !targets.length || targets.length > 100) return
      if (s.range === 'custom' && !o.pages) throw Error('pages')
      if (repeat && confirm !== key) return ask(key)
      ask(false); send(true)
      try {
        const result = await run('enqueue', { ids:targets, options, confirmed:repeat ? Object.fromEntries(found.map(id => [id, matches[id]])) : undefined })
        if (result?.skipped) return notify(problem('existing'))
        set({ selected: store.snapshot().selected.filter(id=>!s.selected.includes(id)), tab: 'jobs' })
      } finally { send(false) }
    })
    return <><FilePicker state={s} busy={busy} matches={matches} view={view}/><section className="pz-settings">
      <div className="pz-row"><h3>{t('翻译设置','Translation settings')}</h3><Button className="ghost" onClick={() => set({ options: defaults, range: 'all' })}>{t('恢复默认','Reset')}</Button></div>
      <div className="pz-langs">{language('from')}<Button icon="swap" className="ghost" title={t('交换语言','Swap languages')} onClick={() => change({ from: o.to, to: o.from })}/>{language('to')}</div>
      <ModelPicker state={s} change={change}/>
      {!s.loadingModels && !hasModel && <small className="pz-warn">{t('请从 DSH 模型列表中选择可用模型。','Choose an available DSH model.')}</small>}
      <div className="pz-row"><span>{t('翻译范围','Pages')}</span><div className="pz-segments">{Object.entries({all:t('全文','All'),first:t('第 1 页','First'),custom:t('自定义','Custom')}).map(([v,text]) => <button key={v} aria-pressed={s.range===v} onClick={() => set({range:v,options:{ ...o,pages:v==='first'?'1':'' }})}>{text}</button>)}</div></div>
      {s.range==='custom' && <input aria-label={t('页码范围','Page ranges')} value={o.pages} placeholder={t('页码范围，例如 1-3,5,8','Page range, e.g. 1-3,5,8')} onChange={e => change({pages:e.target.value.replaceAll('，',',').replace(/\s/g,'')})}/>}
      <div className="pz-row pz-wrap"><span>{t('输出格式','Output')}</span><div className="pz-inline pz-wrap">{checked('dual', t('双语版','Bilingual'))}{checked('mono', t('单语版','Translated'))}{checked('glossary', t('术语表','Glossary'))}</div></div>
      <details><summary>{t('高级设置','Advanced options')}</summary>
        <RateSettings defaults={s.defaultRates} options={o} change={change}/>
        <div className="pz-options">{checked('tables', t('翻译表格','Translate tables'))}{checked('alternating', t('交替双语页','Alternating pages'))}{checked('ocr', t('扫描件兼容','Scan compatibility'))}{checked('ignoreCache', t('忽略翻译缓存','Ignore cache'))}</div></details>
      {!(o.mono || o.dual) && <small className="pz-warn">{problem('format')}</small>}
      {o.from===o.to && <small className="pz-warn">{problem('languages')}</small>}
      {!!queued && <small>{t(`${queued} 篇已排队或正在翻译，不会重复提交。`, `${queued} queued or running; these won't be submitted again.`)}</small>}
      {targets.length > 100 && <small className="pz-warn">{t('每批最多提交 100 篇。','Submit up to 100 documents per batch.')}</small>}
      {plan?.error && <small className="pz-warn">{problem(plan.error)}</small>}
      {!!found.length && !all && <label className="pz-check"><input type="checkbox" checked={repeat} onChange={e=>toggle(e.target.checked ? key : null)}/>
        {t(`同时重译已有译文的 ${found.length} 篇文档`, `Also retranslate ${found.length} matched documents`)}</label>}
      <button className="pz-cta" onClick={queue} disabled={!s.engine?.ready || !checking || !plan?.matches || sending || s.disconnected || !targets.length || targets.length > 100}>
        <Icon icon={allBusy?'clock':'play'}/>{allBusy ? t('已全部加入队列','All already queued') : checking && !plan ? t('正在检查译文…','Checking…') : all ? t('重新翻译','Translate again') : t('开始翻译','Translate')}{!allBusy && s.selected.length>1 && plan?.matches ? ` (${targets.length})`:''}
      </button>
      {confirm===key && <Dialog title={t('已有相同配置的译文','Matching translations found')} close={() => ask(false)}>
        <p>{t(`重新翻译 ${found.length} 篇文档会再次消耗模型额度。成功后优先显示新译文，原文件保留。`, `Retranslating ${found.length} documents uses additional quota. New results become primary only on success. Existing files are kept.`)}</p>
        <div className="pz-row pz-wrap">
          {found.length===1 && <Button onClick={()=>view(found[0])}>{t('查看已有译文','View existing translation')}</Button>}
          <Button onClick={()=>ask(false)}>{t('取消','Cancel')}</Button><Button onClick={queue}>{t('确认重新翻译','Confirm retranslation')}</Button>
        </div>
      </Dialog>}
    </section></>
  }
  function Cover({ id }) {
    const ref = useRef(null)
    const [image, show] = useState('')
    useEffect(() => {
      let live = true
      const load = () => store.call('cover',{id}).then(src => { if(live) show(src) }).catch(()=>{})
      if (!window.IntersectionObserver) { load(); return () => { live = false } }
      const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); load() } })
      observer.observe(ref.current)
      return () => { live = false; observer.disconnect() }
    }, [id])
    return <span ref={ref} className="pz-cover">{image ? <img src={'data:image/jpeg;base64,'+image} alt=""/> : <Icon icon="doc" size={24}/>}</span>
  }
  // Check on entry, after closing details and when new results arrive, not on each status poll.
  function useMissingPdfs(s, docs) {
    const [missing, update] = useState(new Set())
    const visible = new Set(docs.filter(d=>!d.trash).map(d=>d.id))
    const done = s.jobs.filter(j=>j.status==='done' && visible.has(j.doc))
    const key = JSON.stringify(done.map(j=>j.id))
    useEffect(() => {
      if (s.detail) return
      let live = true
      const check = async () => {
        const ids = [...new Set(done.map(j=>j.doc))], unavailable = new Set()
        for (let i=0; live && i<ids.length; i+=100) {
          const batch = await store.call('missingPdfs',{ids:ids.slice(i,i+100)})
          for (const id of batch) unavailable.add(id)
        }
        if (live) update(unavailable)
      }
      check().catch(()=>{ if (live) notify(t('无法检查本地译文，请重新打开文库。','Cannot check local files. Reopen the library.'),true) })
      return ()=>{ live=false }
    }, [key, s.detail])
    return missing
  }
  function Cards({ state:s, items, list, picker, missing }) {
    const latest = new Map()
    for (const job of s.jobs) {
      if (active(job) || (job.status==='done' && !latest.has(job.doc))) latest.set(job.doc,job)
    }
    return <div className={'pz-cards'+(list?' list':'')}>{items.map(doc => {
      const job = latest.get(doc.id)
      const status = job?.status==='done' ? (missing.has(doc.id) ? 'unavailable' : 'translated') : job?.status || 'empty'
      const checked = picker?.selected.has(doc.id)
      const disabled = picker && (picker.locked.has(doc.id) || (!checked && picker.full))
      return <button key={doc.id} className="pz-card" aria-pressed={checked} disabled={disabled}
        onClick={() => picker ? picker.toggle(doc.id) : set({detail:doc.id, resultId:null, saved:null})}>
        <Cover id={doc.id}/><span className="pz-grow"><strong title={doc.name}>{doc.name}</strong>
          <small>{size(doc.size)}{doc.pages ? ` · ${doc.pages} ${t('页','pp')}` : ''}</small>
          {picker && s.selected.includes(doc.id) ? <small>{t('已添加','Already added')}</small> : <Badge status={status}/>}
        </span>
        {picker ? <span className="pz-pick-mark">{checked && <Icon icon="check" size={15}/>}</span> : list && <small>{date(job?.created || doc.created)}</small>}
      </button>
    })}</div>
  }
  function Recent({state:s}) {
    const last = new Map(s.docs.filter(d=>!d.trash).map(d=>[d.id,d.created]))
    for(const job of s.jobs) if (last.has(job.doc)) last.set(job.doc,Math.max(job.created,last.get(job.doc)))
    const items = s.docs.filter(d => !d.trash).sort((a,b)=>last.get(b.id)-last.get(a.id)).slice(0,3)
    const missing = useMissingPdfs(s,items)
    return <section className="pz-recent"><div className="pz-row"><h3><Icon icon="clock"/>{t('最近文档','Recent documents')}</h3><Button className="ghost" onClick={() => set({tab:'library'})}>{t('查看全部','View all')}<Icon icon="arrow"/></Button></div>
      {items.length ? <Cards items={items} state={s} missing={missing}/> : <div className="pz-empty"><span>{t('上传后，原文和翻译版本会保留在本机文库。','Your original documents and translations will appear here.')}</span><Button icon="folder" onClick={() => set({ importing: true })}>{t('导入历史译文','Import past work')}</Button></div>}
    </section>
  }
  function LibraryView({state:s}) {
    const [filter, choose] = useState('all')
    const [query, search] = useState('')
    const missing = useMissingPdfs(s,s.docs)
    const done = new Set(s.jobs.filter(j => j.status==='done').map(j=>j.doc))
    const items = s.docs.filter(d => Boolean(d.trash)===(filter==='trash') && d.name.toLowerCase().includes(query.trim().toLowerCase()) && (filter==='all'||filter==='trash'||filter===(missing.has(d.id)?'unavailable':done.has(d.id)?'done':'empty')))
    const [draft, mark] = useState([])
    const locked = new Set([...s.selected, ...s.jobs.filter(active).map(j=>j.doc)])
    const room = Math.max(0, 100-s.selected.length)
    const available = new Set(s.docs.filter(d=>!d.trash && !locked.has(d.id)).map(d=>d.id))
    const added = draft.filter(id=>available.has(id)).slice(0,room)
    const selected = new Set([...s.selected,...added])
    const visible = items.map(d=>d.id).filter(id=>available.has(id))
    const all = visible.length>0 && visible.every(id=>selected.has(id))
    const toggleAll = () => mark(all ? added.filter(id=>!visible.includes(id)) : [...new Set([...added,...visible])].slice(0,room))
    const picker = s.picking ? {selected, locked, full:added.length>=room,
      toggle:id=>mark(selected.has(id) ? added.filter(item=>item!==id) : [...added,id])} : null
    const finish = commit => set({tab:'home', picking:false, selected:commit ? [...s.selected,...added] : s.selected})
    const filters = {all:t('全部文档','All files'),done:t('已翻译','Translated'),unavailable:t('译文缺失','PDF missing'),empty:t('未翻译','Untranslated')}
    if (!picker) filters.trash = t('回收站','Trash')
    return <section className="pz-library">
      {picker && <div className="pz-row pz-wrap pz-msg">
        <div className="pz-inline"><Button disabled={!visible.length || (picker.full && !all)} onClick={toggleAll}>{all?t('取消全选','Deselect visible'):t('全选当前结果','Select visible')}</Button>
          <small role="status">{t(`已选 ${selected.size} / 100`,`Selected ${selected.size} / 100`)}</small></div>
        <div className="pz-inline"><Button onClick={()=>finish(false)}>{t('取消','Cancel')}</Button>
          <Button disabled={!added.length} onClick={()=>finish(true)}>{t(`加入待翻译（${added.length}）`,`Add to selection (${added.length})`)}</Button></div>
      </div>}
      <div className="pz-row pz-wrap"><label className="pz-search"><Icon icon="search"/><input type="search" placeholder={t('搜索文件名','Search documents')} value={query} onChange={e=>search(e.target.value)}/></label>
        <select aria-label={t('筛选','Filter')} value={filter} onChange={e=>choose(e.target.value)}>{Object.entries(filters).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select>
        <Button icon={s.list?'grid':'list'} title={t('切换视图','Switch view')} onClick={() => set({list:!s.list})}/>
        {!picker && <Button icon="folder" onClick={() => set({ importing:true })}>{t('导入历史译文','Import past work')}</Button>}
      </div>
      {items.length ? <Cards items={items} state={s} missing={missing} list={s.list} picker={picker}/> : <div className="pz-empty">{t('没有符合条件的文档','No matching documents')}<Button onClick={()=>set({tab:'home',picking:false})}>{t('去上传','Upload PDF')}</Button></div>}
    </section>
  }
  function Export({ id, job, kind, file }) {
    const [busy, working] = useState(false)
    const save = () => perform(async () => {
      working(true)
      try {
        const result = await store.call('export', { id, job, kind, details: true })
        set({ notice: null, saved: typeof result === 'string' ? { path: result } : result })
      } finally { working(false) }
    })
    if (file) return <Button className={'pz-file '+kind} disabled={busy} onClick={save}>
      <Icon icon={{original:'doc',mono:'logo',dual:'dual',glossary:'table'}[kind]} size={20}/>
      {outputs()[kind]}<Icon icon="down"/>
    </Button>
    return <Button icon="down" disabled={busy} onClick={save}>{outputs()[kind]}</Button>
  }
  function stageLabel(stage) {
    const names = {
      prepare:'准备文档', 'Parse PDF and Create Intermediate Representation':'解析 PDF', 'Parse Page Layout':'分析版面',
      'Parse Formulas and Styles':'识别公式与样式', 'Translate Paragraphs':'翻译正文', 'Typesetting':'排版',
      'Generate drawing instructions':'生成页面', 'Save PDF':'保存 PDF', 'Extract Terms':'提取术语',
    }
    return t(names[stage] || stage, stage==='prepare'?'Preparing':stage)
  }
  function Task({ job, doc, detail=false, current, history=[], clear, busy }) {
    const p = current?.id === job.id ? current : null
    const o = job.options
    const seconds = ((job.finished-job.started)/1000).toFixed(1)
    const act = action => perform(()=>run(action,{id:job.id}))
    const configure = () => set({tab:'home', picking:false, selected:[doc.id],
      options:{...defaults, ...o}, range:o.pages ? (o.pages==='1' ? 'first' : 'custom') : 'all'})
    return <article className="pz-task">
      <div className="pz-row"><div className="pz-grow">
        {detail ? <strong>{date(job.created)}</strong> : <button className="pz-elide pz-title-link" title={doc.name} onClick={() => set({detail:doc.id, resultId:job.status==='done' ? job.id : null})}>{doc.name}</button>}
        <small title={`${o.provider || 'openai-codex'} · ${t('并发','Concurrency')} ${o.concurrency || 1} · QPS ${o.qps || 1}`}>
          {!detail && date(job.created)+' · '}{o.from} → {o.to} · {route(o)} · {o.pages ? t(`第 ${o.pages} 页`,`p. ${o.pages}`) : t('全文','All')}
          {job.started && job.finished ? ` · ${seconds}s`:''}{job.tokens != null ? ` · ${job.tokens.toLocaleString()} tokens`:''}</small>
      </div><Badge status={job.status}/>
        {active(job) && <Button onClick={()=>act('cancel')}>{t('取消','Cancel')}</Button>}
        {unsuccessful(job) && <Button disabled={busy} icon="refresh" onClick={()=>act('retry')}>{t('重试','Retry')}</Button>}
        {removable(job) && <Button className="ghost" icon="trash" title={t('删除本条记录','Remove record')} onClick={()=>clear([job.id])}/>}
      </div>
      {p && <><progress max="100" value={p.progress}/><small>{stageLabel(p.stage)} · {p.progress}%</small></>}
      {job.error && <small className="pz-warn">{problem(job.error)}</small>}
      {job.status==='done' && <div className="pz-inline pz-wrap">
        {job.outputs.map(kind=><Export key={kind} id={job.doc} job={job.id} kind={kind}/>)}
        <Button className="ghost" disabled={busy} icon="refresh" onClick={configure}>{t('重新翻译','Translate again')}</Button>
      </div>}
      {job.status==='done' && history[0]?.status==='failed' && history[0].created>=job.created &&
        <small className="pz-warn">{t('最近一次翻译失败，原译文已保留。','The latest translation failed. Earlier files are still available.')}</small>}
      {history.length>0 && <details className="pz-history"><summary>{t('历史记录','History')} · {history.length}</summary>
        {history.map(item=><Task key={item.id} job={item} doc={doc} detail clear={clear} busy={busy}/>)}
      </details>}
    </article>
  }
  function Tasks({ state:s }) {
    const [filter, choose] = useState('all')
    const [query, search] = useState('')
    const [pending, clear] = useState(null)
    const docs = new Map(s.docs.filter(d=>!d.trash).map(d=>[d.id,d]))
    const jobs = s.jobs.filter(j=>docs.has(j.doc) && !j.legacy)
    const busy = new Set(jobs.filter(active).map(j=>j.doc))
    const filters = {all:t('全部','All'), live:t('进行中','Active'), done:t('已完成','Completed'), issues:t('异常','Issues')}
    const term = query.trim().toLowerCase()
    const groups = new Map(), cleanable = []
    for (const job of jobs) {
      if (filter==='live' && !active(job) || filter==='done' && job.status!=='done' || filter==='issues' && !unsuccessful(job)) continue
      const {model,modelName,provider} = job.options
      if (term && ![docs.get(job.doc).name,model,modelName,provider].some(v=>v?.toLowerCase().includes(term))) continue
      if (!groups.has(job.doc)) groups.set(job.doc,[])
      groups.get(job.doc).push(job)
      if (removable(job)) cleanable.push(job.id)
    }
    // Status returns newest first; a later failed attempt must not hide a successful version.
    const cards = [...groups.values()].map(items=>{
      const job = items.find(active) || items.find(j=>j.status==='done') || items[0]
      return {job,history:items.filter(j=>j!==job)}
    })
    const live = cards.filter(c=>active(c.job)).reverse()
    const rest = cards.filter(c=>!active(c.job))
    const remove = () => perform(async()=>{
      const ids = pending
      clear(null)
      const count = await run('clearAttempts',{ids,confirm:true})
      notify(t(`已清理 ${count} 条记录`, `Removed ${count} records`))
    })
    return <section className="pz-tasks">
      <div className="pz-row pz-wrap">
        <div className="pz-segments">{Object.entries(filters).map(([key,label])=><button key={key} aria-pressed={key===filter} onClick={()=>choose(key)}>{label}</button>)}</div>
        <label className="pz-search"><Icon icon="search"/><input type="search" placeholder={t('搜索文件名或模型','Search file or model')} value={query} onChange={e=>search(e.target.value)}/></label>
        <Button disabled={!cleanable.length} onClick={()=>clear(cleanable)}>{t('清理异常记录','Clear issues')}</Button>
      </div>
      {[...live,...rest].map(({job,history})=><Task key={job.doc} doc={docs.get(job.doc)} job={job} history={history} clear={clear} busy={busy.has(job.doc)||!!s.uploading} current={s.current}/>)}
      {!cards.length && <div className="pz-empty">{jobs.length?t('没有匹配的任务','No matching tasks'):t('还没有翻译任务','No translation tasks yet')}<Button onClick={()=>set({tab:'home'})}>{t('新建翻译','New translation')}</Button></div>}
      {pending && <Dialog title={t('清理任务记录','Remove task records')} close={()=>clear(null)}>
        <p>{t(`删除选中的 ${pending.length} 条失败或取消记录？不会删除原文、译文或术语表。`, `Remove ${pending.length} failed or cancelled records? Original files, translations and glossaries are kept.`)}</p>
        <div className="pz-inline"><Button onClick={()=>clear(null)}>{t('取消','Cancel')}</Button><Button className="danger" onClick={remove}>{t('确认清理','Remove')}</Button></div>
      </Dialog>}
    </section>
  }
  function Detail({doc,state:s}) {
    const [edit, editing] = useState(false)
    const [title, rename] = useState(doc.name.slice(0,-4))
    const [deleting, confirm] = useState(false)
    const close = ()=>set({detail:null,resultId:null})
    const editDoc = action => perform(async () => {
      await run(action,{id:doc.id,name:title.trim().replace(/\.pdf$/i,'')+'.pdf'})
      if(action==='rename') editing(false)
      else set({detail:null,selected:s.selected.filter(id=>id!==doc.id)})
    })
    const [files, load] = useState(null)
    const [chosen, choose] = useState(s.resultId)
    useEffect(() => {
      if (doc.trash) return
      let live = true
      store.call('results',{id:doc.id}).then(rows=>{ if(live) load(rows) },()=>{ if(live) load(false) })
      return ()=>{ live=false }
    }, [doc.id, doc.trash, s.revision])
    const results = (files || []).map(row => ({...s.jobs.find(j=>j.id===row.id), ...row})).filter(j=>j.options)
    const hasPdf = j => j.outputs.some(k=>k==='mono' || k==='dual')
    const selected = results.find(j=>j.id===chosen) || results.find(hasPdf) || results[0]
    const missing = Array.isArray(files) && !results.some(hasPdf) && s.jobs.some(j=>j.doc===doc.id && j.status==='done')
    const translations = ['mono','dual'].filter(k=>selected?.outputs.includes(k))
    const versionLabel = j => `${j.legacy ? t('历史导入','Imported') : `${j.options.provider || 'openai-codex'} / ${j.options.modelName || j.options.model}`} · ${languages[j.options.to] || j.options.to} · ${j.options.pages || t('全文','All')} · ${date(j.created)}`
    return <Dialog title={doc.name} close={close}>
      {doc.trash ? <div className="pz-row"><Button onClick={()=>editDoc('restore')}>{t('恢复文档','Restore')}</Button><Button className="danger" onClick={()=>deleting?editDoc('delete'):confirm(true)}>{deleting?t('确认永久删除所有版本？','Confirm permanent deletion?'):t('彻底删除','Delete forever')}</Button></div> : <>
        <small>{size(doc.size)}{doc.pages ? ` · ${doc.pages} ${t('页','pp')}` : ''}</small>
        <section className="pz-files"><strong>{t('原文','Original')}</strong><Export file id={doc.id} kind="original"/></section>
        {missing && <small className="pz-warn">{t('未找到可用的译文 PDF，原文仍保留。','No usable translated PDF found. The original is retained.')}</small>}
        {files===false && <small className="pz-warn">{problem('operation')}</small>}
        {results.length>1 && <label className="pz-row">{t('译文版本','Version')}<select className="pz-grow" value={selected.id} onChange={e=>choose(e.target.value)}>
          {results.map((j,i)=><option key={j.id} value={j.id}>{results.length-i} · {versionLabel(j)}</option>)}
        </select></label>}
        {!!translations.length && <section className="pz-files"><strong>{t('译文','Translations')}</strong>
          {translations.map(kind=><Export file key={kind} id={doc.id} job={selected.id} kind={kind}/>)}</section>}
        {selected?.outputs.includes('glossary') && <section className="pz-files"><strong>{t('术语表','Glossary')}</strong>
          <Export file id={doc.id} job={selected.id} kind="glossary"/></section>}
        <div className="pz-row pz-wrap pz-file-actions">
          <Button icon="folder" onClick={()=>perform(()=>store.call('folder',{id:doc.id}))}>{t('打开文件夹','Open folder')}</Button>
          <div className="pz-inline"><Button onClick={()=>editing(!edit)}>{t('重命名','Rename')}</Button>
          <Button icon="trash" title={t('移入回收站','Trash')} onClick={()=>editDoc('trash')}/></div>
        </div>
        {edit && <div className="pz-row"><input className="pz-grow" value={title} onChange={e=>rename(e.target.value)}/><Button disabled={!title.trim()} onClick={()=>editDoc('rename')}>{t('保存','Save')}</Button></div>}
        {s.saved && <Saved {...s.saved}/>}
      </>}
    </Dialog>
  }
  function Saved({path, duplicate}) {
    return <div className="pz-msg pz-row pz-wrap">
      <div className="pz-grow" role="status">
        <strong>{duplicate ? t('文件已存在，未重复下载','File already exists. No new copy saved.') : t('已导出','Exported')}</strong>
        <small className="pz-path" title={path}>{path}</small>
      </div>
      <Button icon="folder" onClick={()=>perform(()=>store.call('folder'))}>{t('打开目录','Open folder')}</Button>
      <Button icon="x" className="ghost" title={t('关闭','Close')} onClick={()=>set({saved:null})}/>
    </div>
  }
  function Import() {
    const close = () => set({importing:false})
    const [busy, working] = useState(false)
    const start = () => perform(async () => {
      working(true)
      try {
        const { imported, failed, skipped } = await run('import')
        set({tab:'library',picking:false,importing:false})
        notify(t(`导入 ${imported} 个版本，跳过 ${skipped}，失败 ${failed}`,`${imported} imported, ${skipped} skipped, ${failed} failed`),failed>0)
      } finally { working(false) }
    })
    return <Dialog title={t('导入历史译文','Import translations')} close={close}>
      <p>{t('从本项目的 pdf2zh_files 复制原文、译文和术语表。相同原文合并为一篇，不同任务保留为版本。不会删除旧文件，也不会调用模型。','Copy matching PDFs and glossaries from pdf2zh_files. Duplicate originals share one record; translations are kept as versions. No files removed or model calls.')}</p>
      <Button onClick={start} disabled={busy}>{busy?t('正在导入…','Importing…'):t('确认导入','Import')}</Button>
    </Dialog>
  }
  function Notice() {
    const {notice} = useStore()
    return notice && <div className={'pz-notice'+(notice.isError?' error':'')} role="status">{notice.message}</div>
  }
  function Panel() {
    const s = useStore()
    const doc = s.docs.find(d=>d.id===s.detail)
    const count = s.jobs.filter(active).length
    useEffect(() => {
      store.sync()
      store.loadModels()
    }, [])
    return <div className="pz">
      <style>{css}</style>
      <div className="pz-content">
        <header className="pz-row pz-wrap">
          <div className="pz-inline"><span className="pz-logo"><Icon size={27}/></span><div><h2>{label('label')}</h2><small>PDFMathTranslate Next</small></div></div>
          <Service state={s}/>
        </header>
        <nav aria-label={label('label')}>
          {Object.entries(tabs()).map(([key,text])=><button key={key} aria-current={key===s.tab?'page':undefined} onClick={()=>set({tab:key,picking:false})}>
            {text}{key==='jobs' && count>0 && <span>{count}</span>}
          </button>)}
        </nav>
        {!s.engine?.ready || (s.status === 'starting' && s.assets) ? <EngineSetup state={s}/> : s.error && <div className="pz-msg pz-warn">{problem(s.error)}</div>}
        {s.saved && !doc && <Saved {...s.saved}/>}
        {s.tab === 'home' && <><div className="pz-columns"><Settings state={s}/></div><Recent state={s}/></>}
        {s.tab === 'library' && <LibraryView state={s}/>}
        {s.tab === 'jobs' && <Tasks state={s}/>}
        {doc && <Detail key={doc.id} doc={doc} state={s}/>}
        {s.importing && <Import/>}
      </div>
      <Notice/>
    </div>
  }
  function Trailing({active: isOpen}) {
    const s = useStore()
    const count = s.jobs.filter(active).length
    return <>{count ? <span style={{ fontSize: 12, fontVariantNumeric:'tabular-nums' }}>{count}</span> : null}
      {!isOpen && s.notice && Toast && <Toast key={s.notice.message} text={s.notice.message} onDone={()=>set({notice:null})}/>}
    </>
  }
  ctx.slots.inject('main', () => ctx.slots.register({name:'main',key:name,locale:namespace},Panel))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name:'sidebar.panellist',id:name,order:30,label:()=>label('label'),locale:namespace,
  },({size})=><Icon size={size}/>))
  ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({name:'sidebar.panellist.trailing',id:name},Trailing))
}
