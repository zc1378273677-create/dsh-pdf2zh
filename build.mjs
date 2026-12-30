// Only needed when editing the panel. DSH loads the committed, self-contained bundle.
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
const ts = createRequire(import.meta.url)('typescript')
const file = name => new URL(name, import.meta.url)
const css = await readFile(file('panel.css'), 'utf8')
const { outputText, diagnostics } = ts.transpileModule(await readFile(file('panel.jsx'), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  fileName: 'panel.jsx', reportDiagnostics: true,
})
if (diagnostics.length) throw Error(diagnostics.map(x => x.messageText).join('\n'))
const bundle = `// Generated from panel.jsx and panel.css with npm run build.\nwindow.__ModuleLoader__.load({ id: 'dsh-pdf2zh', factory(require) {\nconst css = ${JSON.stringify(css)};\n${outputText}\nreturn { name, inject: ['slots', 'locale', 'remote', 'layout'], apply };\n} });\n`
await writeFile(file('client.js'), bundle)
