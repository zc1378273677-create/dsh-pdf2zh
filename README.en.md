# dsh-pdf2zh · Translate PDF

[简体中文](README.md) · English · [What’s new](#v060-highlights) · [Agent setup](#copy-this-to-your-agent) · [Manual setup](#manual-setup) · [Screenshots](#screenshots) · [Releases](https://github.com/zc1378273677-create/dsh-pdf2zh/releases)

Drop a PDF into the DeepSeek Harness (DSH) sidebar, choose a model and page range, then export **bilingual PDFs, translated PDFs and CSV glossaries**. Originals and previous translations stay in your local library. Powered by [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next).

**Windows x64 / Linux** · [Stable v0.6.0](https://github.com/zc1378273677-create/dsh-pdf2zh/releases/tag/v0.6.0)

> **Privacy and cost:** No extra API key is needed. The plugin does not read or copy OAuth credentials. Translation sends text fragments to the selected model provider through DSH and may incur charges. Use only documents you can share with that provider.

![Translate PDF: import files and select languages, model, pages and outputs (sample data)](screenshots/translate.png)

## v0.6.0 highlights

**Translate only what’s missing.** Select 10 papers from the library. If 6 already have all the requested files with matching settings, only the other 4 are submitted by default. You can opt in and confirm to translate the matched papers again.

- **Translate:** Select up to 100 documents from the library and keep selections across searches. Open a matching translation under the filename, even while another job for that paper is queued. The same document won’t be queued twice.
- **Library:** Export the original, translated PDF, bilingual PDF and glossary separately. When settings and available outputs match, only the latest version is shown. Older files stay on disk. Use the **PDF missing** filter to find unavailable translations.
- **Tasks:** Each document has one card showing the model and provider, with earlier jobs collapsed. Filter by status, search by filename or model, and clear failed or cancelled attempts in bulk without deleting translations.
- **First startup:** Choose to download assets after installation (~337 MB for an empty cache). Up to four CMaps, fonts or layout models download at once, with overall progress, speed and estimated time remaining.

**Why didn’t the same model match?** Models with the same ID from different providers are treated separately. Languages, page ranges and options such as OCR also matter. Concurrency and QPS do not. All requested outputs must be available.

Upgrading from v0.5.1? Keep your local library, compatible engine and cached assets. After updating, quit DSH completely from the system tray and restart it.

## Copy this to your Agent

Use the copy button on the code block and paste it into an agent with access to your computer. Prefer to do it yourself? See [manual setup](#manual-setup).

```text
Help me install and verify the Translate PDF plugin and engine in DeepSeek Harness (DSH).
Use only the releases from:
https://github.com/zc1378273677-create/dsh-pdf2zh

1. Identify my OS and active DSH profile (desktop or web). Ask if unsure.
   Do not downgrade or overwrite a different plugin with the same name.
2. Use stable v0.6.0 on Linux or Windows x64. Stop and let me know on other platforms.
3. Verify the .tgz against SHA256SUMS from the same release, then install and enable it.
   Keep TLS verification enabled.
4. Check Python. Git is not needed to install the engine.
   On Windows try DSH's Python first. Do not edit the registry.
   Ask before installing system software or restarting DSH. Reuse a working engine or
   install it from the Translate PDF panel.
   Keep a configured host index, otherwise use Automatic. Ask before changing mirrors.
5. Check the sidebar and engine status. Report what you verified and any steps I must do.
   Do not open my PDFs, call a model or print secrets. Redact names, paths and accounts.
```

## Screenshots

All screenshots use sample data. Click an image to enlarge it.

| Library · Search and filter | Tasks · Track progress and export |
| :---: | :---: |
| [![Sample documents and translation status](screenshots/library.png)](screenshots/library.png) | [![Grouped tasks with collapsed history](screenshots/tasks.png)](screenshots/tasks.png) |

**Stable v0.6.0** bundles the adapted engine without requiring Git. It lets you choose the package index and export folder. Exporting an identical file again shows its existing location instead of making another copy.

| Service settings · Index and export folder | Document details · Versions and glossaries |
| :---: | :---: |
| [![Automatic mirror selection and sample export folder](screenshots/setup-rc.png)](screenshots/setup-rc.png) | [![Original, translations and glossary exports](screenshots/export-rc.png)](screenshots/export-rc.png) |

## Manual setup

In DSH Desktop, open **Plugins → Add plugin**, paste the URL below, then install and enable the plugin. After upgrading, quit DSH from the system tray and restart it.

**Windows x64 / Linux · Stable v0.6.0**

```text
https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.6.0/dsh-pdf2zh-0.6.0.tgz
```

> Paste the URL in the plugin field, not the registry field. Keep the default registry. If pnpm 11.7.0 reports `ERR_PNPM_MISSING_TARBALL_INTEGRITY` on reinstall, try adding the same URL with `?download=retry1.tgz` appended to fetch the asset again. Do not delete the DSH lockfile or disable verification.

1. **Check prerequisites.** Use a local DSH host with `node:sqlite`, panel support and a configured text model. Allow at least 3 GB of free space. The engine requires Python 3.10–3.13 (3.12 recommended) with `venv` and `ensurepip`.
   - **Windows:** No Git required. The installer tries DSH's Python first, without registry changes. Only install [Python 3.12 x64](https://www.python.org/downloads/windows/) if there is no working interpreter. Restart DSH after installing new software.
   - **Linux:** Some distributions require a separate `python3-venv` package. After versioned PATH commands, the installer checks the primary DSH runtime’s `dependencies/python/bin` before trying `python3`. For a private Python, add its actual `bin` directory to the `PATH` used to launch DSH, then fully quit and restart DSH. Changing `PATH` in a terminal cannot update an already running desktop process.
2. **Set up the engine.** Open **Translate PDF**. Optionally select post-install startup to fetch assets (~337 MB for a cold start), then click **Install engine**. Otherwise assets download on first start. Preloading does not submit translation jobs. Compatible engines are reused. The installer checks download mirrors automatically. A configured host `PIP_INDEX_URL` still takes priority by default.
3. **Try one page.** Choose a PDF you can share, the target language, a model and the first page. The first launch may download fonts and layout models. Export from Tasks or the library when the job finishes.

> **Installation tips:** Use this repository's `.tgz`, not GitHub's source archive. If DSH reports a certificate error while adding the plugin, download and verify the `.tgz` in a browser, then add it by local path. Keep TLS verification enabled. A different project offers a `pdf2zh` tool under the same package name. Use separate profiles if you need both.

### Windows x64 / Linux v0.6.0 · Installation details

[Find the install button](screenshots/install.png)

The installer checks the bundled engine wheel’s SHA-256, downloads third-party dependencies, installs into a private virtual environment and checks imports. The adapter is built from the [pinned upstream wheel and patch](engine/upstream.json) before release. No Git is needed on the user’s machine. Keep DSH running. Browsing, uploading and exporting do not require the engine.

**Package index:** After you click Install, Automatic checks PyPI, Huawei Cloud, Tsinghua, USTC and Aliyun for the required Gradio version and samples the first 32 KiB of each wheel. The first valid response wins. If none succeeds within about six seconds, pip tries PyPI. Manual and host selections skip probing. The installer uses one index, a 120-second socket timeout and up to five retries. It does not change system settings.

**First startup:** Missing BabelDOC CMaps, fonts and layout models use independent probes across available ModelScope, HF Mirror, GitHub and Hugging Face endpoints. Up to four files download concurrently with per-file SHA3-256 verification and automatic fallback. The panel reports speed and, when the total is known, byte progress and an estimated remaining time. Verified files are reused. The tokenizer still manages its own cache.

**Setup progress:** [Downloads](screenshots/download-progress.png) show bytes and a percentage for the current file when available. With older pip, small files, cached wheels or unknown totals, the panel shows available package names, byte counts or cache status instead. [Installation](screenshots/install-progress.png) counts packages installed before verifying the engine. Compatible engines are reused.

For `dsh web` only, you can instead install from the command line and restart the web host. Desktop uses a separate profile.

```sh
dsh plugin --profile web add https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.6.0/dsh-pdf2zh-0.6.0.tgz
```

If the banner is missing after upgrading to v0.6.0, quit DSH completely from the system tray and reopen the panel. Open **Service settings → Check again** to refresh the engine status. No installation prompt appears if the engine is already available.

If setup fails, check the Python runtime, Python venv support, PyPI connectivity, and available disk space. Dependencies must have wheels for your platform. The installer ignores user pip configuration and does not modify system Python.

**Reporting a problem?** Include your OS, DSH and plugin versions and the step that failed. Crop screenshots to the plugin and redact usernames, file paths, model accounts and document names. Do not share credentials, sign-in links, raw logs or private PDFs.

## Usage and data

- Drag in PDFs up to 100 MB each, select files from your library, or import a direct HTTPS PDF link. Link imports contact the specified server from the client without credentials or redirects.
- **Translate**: queued files can still show matching translations without being submitted twice. Select up to 100 documents per batch. When the document, provider, model, languages, pages and layout options match and all requested files exist, review the existing translation. Mixed batches skip matches by default. Concurrency and QPS do not affect matching. Retranslation requires confirmation and may consume additional quota.
- **Library**: export originals, translations and glossaries separately. The latest equivalent result is shown without deleting older files. “PDF missing” means no usable translation PDF was found.
- **Tasks**: search or filter by status. History is grouped by document. Translate again opens settings first. Clearing issues removes only failed or cancelled records, never translated files.
- Choose a model, page ranges (e.g. `1-3,5`) and outputs. Jobs run sequentially. Advanced options control concurrency and request rate within a job. Interrupted jobs are never billed again automatically; retry them manually.
- **Service settings → Check engine** starts a separate Python process to load the translation modules (30-second limit). Unlike **Check again**, this tests more than file presence. It does not warm up assets or test model connectivity, layout or exports.
- **Repair engine**: if a managed engine fails to start Python or import modules, stop translation and quit the legacy WebUI. After a failed check, select **Repair engine → Back up and reinstall**. Allow at least 3 GB. The installer preserves the old `.venv` and `.ready` under `.backup-*` in the engine directory. Retry interrupted installs, or fully quit DSH, move the replacement environment and marker aside and move both backed-up items back to their original paths. Backups are not automatically deleted.
- **Manual backup before reinstalling**: if checks repeatedly fail, verify the base Python first. For plugin-managed engines only, fully quit DSH and the legacy WebUI. Inside the relevant `engine-…` directory, rename `.venv` and `.ready` to unused backup names. Leave the library, engine directory and `.dsh-pdf2zh` marker in place. Restart DSH, install and check again. To roll back, quit DSH, move the replacement environment and ready marker aside and restore the original names.
- Browse, upload and export without starting Python. The worker stops after 15 idle minutes by default. Keep DSH open while jobs run. The native panel does not listen on TCP. On Linux it uses a private Unix socket at `~/.cache/pdf2zh-dsh/chat.sock`. Windows uses a session-authenticated local named pipe; launch translation or the legacy WebUI from the panel, not a standalone CLI. The optional legacy WebUI listens on `127.0.0.1:7860`.
- The data directory (`%LOCALAPPDATA%\dsh-pdf2zh` on Windows, `~/.local/share/dsh-pdf2zh/` on Linux) contains `library.db`, original PDFs, thumbnails, translations and `engine-<version>-<revision>/.venv/`. The engine and pip also maintain their own caches. Exports default to `Downloads/PDFMathTranslate`. Deleting a library entry does not remove exported copies.
- **Service settings → Translation and glossary export folder → Choose folder** changes future translated PDF and glossary exports only. The choice survives restarts. Restore the default at any time. The host needs a native directory picker (Zenity or KDialog on Linux). Matching files, including numbered copies, are reused when their contents match. Different contents are saved separately without overwriting.
- Existing directory links at `integrations/dsh` inside an adapted PDFMathTranslate-next checkout keep using that checkout's `.venv`. Import old WebUI files there before switching to the release. Do not enable two instances for the same user.

## Development

Use Node.js 24, Git and Python 3.12 in a source checkout. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Commit `client.js` with any changes to the panel. `python3 scripts/upstream.py check` compares the pinned engine with PyPI. `npm run package -- --test-engine` verifies the upstream tag, wheel and patch, builds the archive and tests the installer in a temporary environment. See the [build and upstream upgrade guide](BUILD.md) (Chinese).

[AGPL-3.0-only](LICENSE). Community plugin, not an official DeepSeek or PDFMathTranslate-next release.
