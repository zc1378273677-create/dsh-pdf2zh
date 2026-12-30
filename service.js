import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { catalog } from './catalog.js'
import { createLauncher } from './launcher.js'
import { UserError } from './library.js'
import { Studio } from './studio.js'

// Apply @Remote's standard initializer without compiling the host plugin.
export class PdfWebUI extends TypertRemoteService {
  constructor(ctx) {
    super(ctx, 'pdf2zh')
    for (const name of ['ensure', 'dispatch']) {
      Remote(this[name], { kind: 'method', name, addInitializer: init => init.call(this) })
    }
    const launcher = createLauncher()
    this.launcher = launcher
    ctx.effect(() => launcher.close)
    const studio = new Studio({
      models: () => catalog(ctx.get('llm')),
    })
    this.studio = studio
    ctx.effect(() => () => studio.close())
  }

  ensure() {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') return 'denied'
    return this.launcher.ensure()
  }

  async dispatch(request) {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') return { error: 'denied' }
    if (typeof request !== 'string' || request.length > 360_000) return { error: 'invalid' }
    try {
      const command = JSON.parse(request)
      const result = command?.action === 'legacy' ? await this.launcher.open() : await this.studio.run(command)
      return { data: result ?? null }
    } catch (error) {
      // Never relay an arbitrary process error, local path or model response.
      return { error: error instanceof UserError ? error.message : 'operation' }
    }
  }
}
