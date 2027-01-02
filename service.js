import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { catalog } from './catalog.js'
import { createLauncher } from './launcher.js'
import { UserError } from './library.js'
import { Studio } from './studio.js'

// Apply @Remote's standard initializer without compiling the host plugin.
class PdfWebUI extends TypertRemoteService {
  constructor(ctx, bridgeEnv) {
    super(ctx, 'pdf2zh')
    for (const name of ['ensure', 'dispatch']) {
      Remote(this[name], { kind: 'method', name, addInitializer: init => init.call(this) })
    }
    const studio = new Studio({
      bridgeEnv, logger: ctx.logger('dsh-pdf2zh'), models: () => catalog(ctx.get('llm')),
      directoryPicker: () => ctx.get('directoryPicker')?.capability(),
    })
    this.studio = studio
    this.launcher = createLauncher(studio.engine.root, 7860, undefined, bridgeEnv)
    studio.legacyBusy = () => this.launcher.busy
    ctx.effect(() => this.launcher.close)
    ctx.effect(() => () => studio.close())
  }

  ensure() {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') return 'denied'
    if (this.studio.engine.pending) return 'busy'
    return this.launcher.ensure()
  }

  async dispatch(request) {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') return { error: 'denied' }
    if (typeof request !== 'string' || request.length > 360_000) return { error: 'invalid' }
    try {
      const command = JSON.parse(request)
      if (command?.action === 'legacy' && this.studio.engine.pending) return { data: 'busy' }
      const result = command?.action === 'legacy' ? await this.launcher.open() : await this.studio.run(command)
      return { data: result ?? null }
    } catch (error) {
      // Never relay an arbitrary process error, local path or model response.
      return { error: error instanceof UserError ? error.message : 'operation' }
    }
  }
}

// Keep the per-instance pipe capability out of serializable plugin config.
export function panelFor(bridgeEnv) {
  return class extends PdfWebUI {
    constructor(ctx) { super(ctx, bridgeEnv) }
  }
}
