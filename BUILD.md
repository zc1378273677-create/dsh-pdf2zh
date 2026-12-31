# 构建、跟进上游与发布

所有命令都从 **`dsh-pdf2zh` 源码仓库根目录**执行，不要在已安装的插件目录或正在使用的 PDFMathTranslate-next 工作区中操作。打包环境需要 Linux、Git、Node.js 24、npm、Bash 和 Python 3.12（含 `venv`、`ensurepip`）。

## 1. 日常构建

```bash
npm ci --ignore-scripts      # 按 package-lock.json 安装 TypeScript
npm run build                # panel.jsx + panel.css → client.js
npm test                     # 模拟 DSH 和模型，不安装 Python 引擎
npm run package              # 重建、测试、校验上游、打包并检查包内文件
```

产物是 `dist/dsh-pdf2zh-<插件版本>.tgz` 和 `dist/SHA256SUMS`。`npm run package` 会访问 GitHub 和 PyPI 验证锁定的版本，但不安装引擎。**发版前**用 `npm run package -- --test-engine`，它还会从打好的 `.tgz` 中运行安装器，在临时目录下载依赖、应用补丁、导入引擎并执行 Python 适配测试。建议预留 3 GB 空间。测试结束自动清理，不访问个人文库或调用真实模型。

Windows 和 Linux 用户安装本测试版都不需要 Git 或 Bash。CI 在 Linux 生成一份归档，校验 SHA-256 后分别交给 Ubuntu 和 Windows x64。两边都执行 Node 测试、清空安装器 PATH 后独立安装、`pip check`、Python 适配测试和跨进程通信测试。后者使用真实 Python 工作进程、模拟排版和模型响应，不下载模型、不计费。Windows 另用 DSH 0.3.0-rc.4 的临时 web 配置测试添加插件。不是 Electron 桌面端的端到端测试。Windows 开发者可在 Git Bash 中解包后执行 `bash scripts/test-engine.sh ./package`；`bash scripts/test-dsh.sh <归档路径>` 会另行安装临时 DSH，切勿指向个人配置。

**随包引擎**：请使用 `npm run package`，不要直接运行 `npm pack`。打包脚本会在临时虚拟环境中按 `scripts/wheel-requirements.txt` 安装并校验构建工具，运行 `scripts/upstream.py verify --bundle`。它校验上游 Git 标签、源码补丁和原始 wheel，执行 `wheel unpack`，应用运行时补丁，再由 `wheel pack` 重建 `RECORD`，保留上游许可证，并以 `<修订号>dsh` 标记本地构建。生成的纯 Python wheel 和 SHA-256 清单位于 `engine/bundle/`，仅随 `.tgz` 分发，不提交 Git。切换引擎版本或修订号时，移走该目录的旧 wheel 后再打包。发布页 `SHA256SUMS` 校验整个插件，包内清单只用于检测主包损坏。

只改面板时，提交面板源码和 `client.js`，不要重建引擎补丁。如果系统的 `python3` 版本不受引擎支持，可用 `PYTHON=python3.12 npm run package -- --test-engine` 指定测试解释器。若桌面端的 npm 启动器报 `npm-prefix.js` 找不到，请改用标准 Node.js 24 自带的 npm。

## 2. 跟进 PDFMathTranslate-next

上游：[GitHub Releases](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next/releases) · [PyPI](https://pypi.org/project/pdf2zh-next/)。插件和引擎版本独立。只有选定的正式版同时具备 Git 标签 `vX.Y.Z` 和 PyPI 通用 wheel 后才升级；不会自动采用未测试的新版本。

```bash
python3 scripts/upstream.py check   # 只读：当前锁定版本与 PyPI 最新版
python3 scripts/upstream.py verify  # 只读：当前版本的 Git 提交、补丁、wheel 校验
```

### 适配新版本或修改现有补丁

以下 `2.10.2` 仅为演练示例。替换成目标版本，使用**尚不存在**的工作目录：

```bash
version=2.10.2
work="../pdf2zh-adapt-$version"
python3 scripts/upstream.py prepare "$version" "$work"
git -C "$work" status --short
git -C "$work" diff --cached
```

`prepare` 只克隆指定标签，随后在新目录执行 `git apply --index --reject`。有冲突会退出并保留已应用的部分。对照 `.rej` 文件逐处移植，确认后删除对应 `.rej`，用 `git -C "$work" add <相对路径>` 暂存修复。不要再对该目录执行 `prepare`，也不要在里面提交适配改动，HEAD 要留在上游标签。

重点复查 `DSHSettings` 注册、Linux Unix socket、Windows 命名管道和会话验证、翻译器缓存隔离、`worker.py` 的参数和事件、旧 WebUI 下载行为、Python 版本与依赖兼容性。上游若改变 wheel 名称、包路径或 Python 支持范围，应先调整构建工具、安装器与界面提示，不能跳过校验。

```bash
# 只导出已经审核并暂存的引擎文件与 tests/test_dsh*.py
python3 scripts/upstream.py export "$work"
git diff -- engine/
npm run package -- --test-engine
```

- `engine/pdf2zh-next.patch` 保留适配代码和回归测试。打包时只应用 `pdf2zh_next/`，测试时另行应用 `tests/`。
- `engine/upstream.json` 是版本来源，包含上游版本、Git 提交、wheel 与补丁的 SHA-256、适配修订号。`export` 先校验真实 PyPI wheel 能应用补丁，再写入这两个文件。不要把版本号硬编码回 JS、Python 或工作流。`engine/constraints.txt` 固定经过验证的 Gradio、gradio-pdf 和 huggingface-hub 组合，其他传递依赖由 pip 解析。上游升级时同步检查约束是否仍适用，不能只测试本机已有的环境。
- 新上游版本从修订号 `1` 开始。同版本修改补丁时自动增加修订号；只改插件界面不会改变修订号。安装路径为 `~/.local/share/dsh-pdf2zh/engine-<版本>-<修订号>/`。Windows 根目录改为 `%LOCALAPPDATA%\dsh-pdf2zh\`。新旧引擎隔离，文库不变。`compatibleLinuxRevision` 仅允许在已确认 Linux 侧兼容时复用旧安装；升级或导出不同补丁后该例外自动移除。不要删除旧引擎目录中的 `pdf2zh_files/`。
- 手头已有完整的上游仓库和目标标签时，可在 `prepare` 或 `verify` 前设置 `PDF2ZH_REPO=/绝对路径/PDFMathTranslate-next`。脚本只从本地 Git 标签克隆，不读取该仓库未提交的改动。PyPI 校验仍需联网，发布 CI 使用官方仓库。

## 3. 发布 GitHub Release

1. 在 `main` 上执行 `npm version patch --no-git-tag-version`（新功能可用 `minor`），同步修改 `package.json` 和 `package-lock.json`。更新两个 README 的版本及下载链接，新建 `releases/v<版本>.md`，包含同一条版本化 `.tgz` 链接。历史发布说明不改。
2. 执行 `npm ci --ignore-scripts` 和 `npm run package -- --test-engine`，核对 `git diff`。建议在独立 DSH 配置安装这个 `.tgz`：验证未安装时的横幅、服务设置、取消和重试；完全退出后重开，检查已有引擎与文库，试译一页。真实翻译会发送文本并可能计费。
3. 提交审核后的代码、文档、锁文件、补丁（若变化）、`client.js` 和发布说明；不要提交 `dist/`、`.venv` 或上游工作目录。工作区干净后执行 `git push origin main`。预发布版可在已配置的 `windows-support` 分支走同一流程，`vX.Y.Z-rc.N` 这类带连字符的版本标签只发布 GitHub Pre-release。等 [Actions](https://github.com/zc1378273677-create/dsh-pdf2zh/actions) 对应分支的两平台预检成功，再在同一提交打标签：

```bash
version=$(node -p "require('./package.json').version")
git tag -a "v$version" -m "dsh-pdf2zh v$version"
git push origin "refs/tags/v$version"
```

[release.yml](.github/workflows/release.yml) 只在版本标签上发布，校验版本和链接、从锁文件构建、核对 `client.js`、验证源码和 wheel、运行实际安装测试，再上传 `.tgz` 和 `SHA256SUMS`。**不会发布 npm，也不会自动提交市场 PR**。检查 [Actions](https://github.com/zc1378273677-create/dsh-pdf2zh/actions)；网络错误可重跑，代码错误请修复后发新版本，不要覆盖已发布标签。

从公开地址重新下载并验证：

```bash
version=$(node -p "require('./package.json').version")
base="https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v$version"
mkdir -p dist/download
(cd dist/download && curl -fLO "$base/dsh-pdf2zh-$version.tgz" && curl -fLO "$base/SHA256SUMS" && sha256sum -c SHA256SUMS)
```

市场若使用固定版本 `tarball:`，验证后再将目录条目更新为新链接。不要用 `latest/download/` 拼接带旧版本号的文件名。回退时重新安装上一版 `.tgz` 并彻底重启 DSH，不需清空文库。
