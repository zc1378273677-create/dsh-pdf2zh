# dsh-pdf2zh · Translate PDF

[简体中文](README.md) · English · [GitHub Releases](https://github.com/zc1378273677-create/dsh-pdf2zh/releases)

Translate PDFs in the DeepSeek Harness (DSH) sidebar with your configured text model. Keep originals and translation history in a local library, queue jobs, and export translated or bilingual PDFs and CSV glossaries. Powered by [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next).

**No additional API key is required. Translation is not offline:** document fragments go to the selected model provider via DSH and can incur charges. The plugin does not read or copy OAuth credentials.

![PDF translation panel with sample data](screenshots/translate.png)

[Library](screenshots/library.png) · [Queue and history](screenshots/tasks.png) — screenshots use sample documents.

## Install v0.5.0-rc.4 on Windows x64 and Linux (release candidate)

> **Package name conflict:** `zc1378273677-create/dsh-pdf2zh` provides the Translate PDF sidebar. The separate `yeahlvy/dsh-pdf2zh` project provides a `pdf2zh` tool under the same package name. Check the owner in the download URL and use separate DSH profiles if you need both.

Use a local DSH host with `node:sqlite`, the panel APIs and a configured text model. Translation requires Git and Python 3.10–3.13 (3.12 recommended) with `venv` and `ensurepip`. Allow at least 3 GB of free space.

On Windows, check `git --version` in PowerShell or install [Git for Windows](https://git-scm.com/download/win). The installer tries DSH’s bundled Python first, then `py.exe` and PATH. It skips incomplete interpreters and does not edit the registry. Only install [Python 3.12 x64](https://www.python.org/downloads/windows/) if no working Python is found. Restart DSH after installing new software. If a DSH upgrade removes the base interpreter, repair the engine. No WSL, Docker or Bash is needed.

1. In DSH Desktop, open **Plugins → Add plugin**, paste the URL below, then install and enable the plugin. After an upgrade, quit DSH completely from the system tray and reopen it. Use the `.tgz` asset rather than GitHub's source archive.

   ```text
   https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.5.0-rc.4/dsh-pdf2zh-0.5.0-rc.4.tgz
   ```

2. Open **Translate PDF**. Choose a **Package index** and click **[Install engine](screenshots/install.png)** in the banner below the tabs or in **Service settings**. Only this explicit action downloads the engine and Python dependencies. The installer checks the SHA-256 of the [pinned PDFMathTranslate-next wheel](engine/upstream.json), applies the bundled adapter in its own virtual environment and checks imports. Keep DSH running. You can cancel and retry.
3. Pick a PDF, languages and model. Try the first page before translating the entire file. The first worker startup may download BabelDOC fonts and layout models.

**Package index:** The default is PyPI unless the DSH host sets `PIP_INDEX_URL` (Host default). If PyPI is slow in mainland China, try [Tsinghua (TUNA)](https://pypi.tuna.tsinghua.edu.cn/simple/) or the [Aliyun mirror](https://mirrors.aliyun.com/pypi/simple/). pip uses a 120-second socket timeout and up to five retries. If a wheel is missing, switch back to PyPI and retry. The installer uses one index per attempt without changing system settings. This choice does not affect the plugin download, fonts, layout models or translation requests.

**Setup progress:** [Downloads](screenshots/download-progress.png) show bytes and a percentage for the current file when available. With older pip, small files, cached wheels or unknown totals, the panel shows available package names, byte counts or cache status instead. [Installation](screenshots/install-progress.png) counts packages installed before applying and verifying the adapter. Compatible engines are reused.

For `dsh web` only, you can instead install from the command line and restart the web host. Desktop uses a separate profile.

```sh
dsh plugin --profile web add https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.5.0-rc.4/dsh-pdf2zh-0.5.0-rc.4.tgz
```

If the banner is missing after upgrading to v0.5.0-rc.4, quit DSH completely from the system tray and reopen the panel. Open **Service settings → Check again** to refresh the engine status. No installation prompt appears if the engine is already available.

If setup fails, check Git and Python on the host's `PATH`, Python venv support, PyPI connectivity, and available disk space. Dependencies must have wheels for your platform. The installer ignores user pip configuration and does not modify system Python.

## Usage and data

- Drag in PDFs up to 100 MB each, select files from your library, or import a direct HTTPS PDF link. Link imports contact the specified server from the client without credentials or redirects.
- Choose a model, page ranges (e.g. `1-3,5`) and outputs. Jobs run sequentially. Advanced options control concurrency and request rate within a job. Interrupted jobs are never billed again automatically; retry them manually.
- Browse, upload and export without starting Python. The worker stops after 15 idle minutes by default. Keep DSH open while jobs run. The native panel does not listen on TCP. On Linux it uses a private Unix socket at `~/.cache/pdf2zh-dsh/chat.sock`. Windows uses a session-authenticated local named pipe; launch translation or the legacy WebUI from the panel, not a standalone CLI. The optional legacy WebUI listens on `127.0.0.1:7860`.
- The data directory (`%LOCALAPPDATA%\dsh-pdf2zh` on Windows, `~/.local/share/dsh-pdf2zh/` on Linux) contains `library.db`, original PDFs, thumbnails, translations and `engine-<version>-<revision>/.venv/`. The engine and pip also maintain their own caches. Exports default to `Downloads/PDFMathTranslate`. Deleting a library entry does not remove exported copies.
- **Service settings → Translation and glossary export folder → Choose folder** changes future translated PDF and glossary exports only. The choice survives restarts. Restore the default at any time. The host needs a native directory picker (Zenity or KDialog on Linux). Matching files, including numbered copies, are reused when their contents match. Different contents are saved separately without overwriting.
- Existing directory links at `integrations/dsh` inside an adapted PDFMathTranslate-next checkout keep using that checkout's `.venv`. Import old WebUI files there before switching to the release. Do not enable two instances for the same user.

## Development

Use Node.js 24, Git and Python 3.12 in a source checkout. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Commit `client.js` with any changes to the panel. `python3 scripts/upstream.py check` compares the pinned engine with PyPI. `npm run package -- --test-engine` verifies the upstream tag, wheel and patch, builds the archive and tests the installer in a temporary environment. See the [build and upstream upgrade guide](BUILD.md) (Chinese).

[AGPL-3.0-only](LICENSE). Community plugin, not an official DeepSeek or PDFMathTranslate-next release.
