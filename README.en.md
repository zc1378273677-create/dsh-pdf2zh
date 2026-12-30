# dsh-pdf2zh · Translate PDF

[简体中文](README.md) · English · [GitHub Releases](https://github.com/zc1378273677-create/dsh-pdf2zh/releases)

Translate PDFs in the DeepSeek Harness (DSH) sidebar with your configured text model. Keep originals and translation history in a local library, queue jobs, and export translated or bilingual PDFs and CSV glossaries. Powered by [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next).

**No additional API key is required. Translation is not offline:** document fragments go to the selected model provider via DSH and can incur charges. The plugin does not read or copy OAuth credentials.

![PDF translation panel with sample data](screenshots/translate.png)

[Library](screenshots/library.png) · [Queue and history](screenshots/tasks.png) — screenshots use sample documents.

## Install v0.4.0 on Linux

> **Package name conflict:** `zc1378273677-create/dsh-pdf2zh` provides the Translate PDF sidebar. The separate `yeahlvy/dsh-pdf2zh` project provides a `pdf2zh` tool under the same package name. Check the owner in the download URL and use separate DSH profiles if you need both.

Use a local DSH host with `node:sqlite`, the panel APIs and a configured text model. Translation requires Git and Python 3.10–3.13 (3.12 recommended) with `venv` and `ensurepip`. Allow at least 3 GB of free space.

1. In DSH Desktop, open **Plugins → Add plugin**, paste the URL below, then install and enable the plugin. Restart if prompted. Use the `.tgz` asset rather than GitHub's source archive.

   ```text
   https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.4.0/dsh-pdf2zh-0.4.0.tgz
   ```

2. Open **Translate PDF → Install engine**. Only this explicit action downloads the engine and Python dependencies. The installer checks the SHA-256 of the PDFMathTranslate-next 2.10.2 wheel, applies the bundled adapter in its own virtual environment and checks imports. Keep DSH running. You can cancel and retry.
3. Pick a PDF, languages and model. Try the first page before translating the entire file. The first worker startup may download BabelDOC fonts and layout models.

For `dsh web` only, you can instead install from the command line and restart the web host. Desktop uses a separate profile.

```sh
dsh plugin --profile web add https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.4.0/dsh-pdf2zh-0.4.0.tgz
```

If setup fails, check Git and Python on the host's `PATH`, Python venv support, PyPI connectivity, and available disk space. Dependencies must have wheels for your platform. Set `PIP_INDEX_URL` to use a trusted mirror. The installer ignores user pip configuration and does not modify system Python.

## Usage and data

- Drag in PDFs up to 100 MB each, select files from your library, or import a direct HTTPS PDF link. Link imports contact the specified server from the client without credentials or redirects.
- Choose a model, page ranges (e.g. `1-3,5`) and outputs. Jobs run sequentially. Advanced options control concurrency and request rate within a job. Interrupted jobs are never billed again automatically; retry them manually.
- Browse, upload and export without starting Python. The worker stops after 15 idle minutes by default. Keep DSH open while jobs run. The native panel uses pipes and a private Unix socket at `~/.cache/pdf2zh-dsh/chat.sock`, not a TCP listener. The optional legacy WebUI listens on `127.0.0.1:7860`.
- `~/.local/share/dsh-pdf2zh/` contains `library.db`, original PDFs, thumbnails, translations and `engine-2.10.2-1/.venv/`. The engine and pip also maintain their own caches. Exports go to the `PDFMathTranslate` folder under Downloads and do not overwrite existing files. Deleting a library entry does not remove exported copies.
- Existing directory links at `integrations/dsh` inside an adapted PDFMathTranslate-next checkout keep using that checkout's `.venv`. Import old WebUI files there before switching to the release. Do not enable two instances for the same user.

## Development

Use Node.js 24. Run `npm install --ignore-scripts`, `npm run build`, `npm test` and `npm pack --dry-run`. Commit the generated `client.js` with panel changes. See [source checkout instructions](README.md#开发与源码适配) for working on the adapter.

[AGPL-3.0-only](LICENSE). Community plugin, not an official DeepSeek or PDFMathTranslate-next release.
