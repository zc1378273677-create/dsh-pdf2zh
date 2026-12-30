# dsh-pdf2zh · PDF 翻译

简体中文 · [English](README.en.md) · [GitHub Releases](https://github.com/zc1378273677-create/dsh-pdf2zh/releases)

在 DeepSeek Harness（DSH）侧栏翻译 PDF，导出单语版、双语对照版和术语表，并在本机管理原文和历次译文。排版和翻译引擎来自 [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next)。

**无需另填 API Key，但翻译并非离线操作。** 插件通过 DSH 调用你选择的文本模型，不读取或复制 OAuth 凭证。翻译会向模型提供商发送文档片段，并可能消耗账号额度。请先确认文档允许发送给该提供商。

![翻译设置和最近文档（示例数据）](screenshots/translate.png)

[查看文库](screenshots/library.png) · [查看任务队列](screenshots/tasks.png)（截图使用示例数据）

## 安装 v0.5.0-rc.4（Windows x64 / Linux 测试版）

> **同名插件提醒：** 本项目是 `zc1378273677-create/dsh-pdf2zh`，提供「PDF 翻译」侧栏。`yeahlvy/dsh-pdf2zh` 是另一个提供 `pdf2zh` 工具的项目。两者使用相同的包名，请核对链接中的仓库所有者，并使用不同的 DSH 配置（profile）安装。

支持 **Windows x64 和 Linux 本机 DSH**，宿主需提供 `node:sqlite`、桌面面板及可用的文本模型。翻译需要 **Git** 和 **Python 3.10–3.13**（推荐 3.12，须包含 `venv` 和 `ensurepip`），建议预留至少 3 GB 空间。部分系统需单独安装 `python3-venv`。不需要手动克隆翻译引擎、打补丁或编译插件。

**Windows 准备工作**：先确认已安装 [Git for Windows](https://git-scm.com/download/win)（在新 PowerShell 中运行 `git --version`）。插件优先检测 DSH 自带的 Python，可用时无需另装 Python 或修改注册表。若仍提示缺少完整的 Python，再安装 [Python 3.12 x64](https://www.python.org/downloads/windows/)（含 `py` 启动器和 pip，勾选添加到 PATH）。安装新软件后请从托盘完全退出并重启 DSH。无需 WSL、Docker 或 Bash。

1. 在 DSH 桌面端打开「插件 → 添加插件」，粘贴下面的安装包链接，安装并启用。**从旧版升级时，请从系统托盘完全退出 DSH 后重开。**请使用 `.tgz`，不要使用 GitHub 自动生成的 Source code 压缩包。

   ```text
   https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.5.0-rc.4/dsh-pdf2zh-0.5.0-rc.4.tgz
   ```

2. 打开「PDF 翻译」，在浅蓝色提示条或右上角「服务设置」选择「下载源」，点击 **[安装翻译引擎](screenshots/install.png)**。国内访问 PyPI 慢时可选 **阿里云**。请保持 DSH 运行，安装可取消、换源后重试。浏览文库、上传和导出不需要安装引擎。
3. 选择一份 PDF、目标语言和 DSH 模型，建议先试译第 1 页。首次启动还可能下载 BabelDOC 字体和版面模型。

使用 `dsh web` 的用户也可执行以下命令，然后重启对应的宿主。`web` 与桌面端不是同一个配置，桌面端请使用上面的插件页面。

```sh
dsh plugin --profile web add https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.5.0-rc.4/dsh-pdf2zh-0.5.0-rc.4.tgz
```

### 下载源和安装进度

- 默认使用 **PyPI 官方**。如果 DSH 已配置 `PIP_INDEX_URL`，则默认沿用「宿主默认」。国内下载慢时可选择[清华大学](https://pypi.tuna.tsinghua.edu.cn/simple/)或[阿里云 PyPI 镜像](https://mirrors.aliyun.com/pypi/simple/)。pip 连接超时设为 120 秒，最多重试 5 次。每次安装只用一个源，不改系统配置。镜像同步可能有延迟，缺包时可切回官方源。换源只影响引擎及 Python 依赖，不影响插件包、首次启动的字体与版面模型或翻译请求。
- [下载进度](screenshots/download-progress.png)显示**当前文件**的下载量、总大小和百分比，切换文件时重新计数。旧版 pip、小文件或总量未知时只显示能获取的包名、已下载量或缓存状态。[安装进度](screenshots/install-progress.png)按实际安装的包数统计，之后应用补丁并验证引擎。已有兼容引擎无需重装。

### 安装位置与排错

**看不到安装按钮？** 如果从旧版切换到 v0.5.0-rc.4，请先保存工作，从系统托盘完全退出 DSH，然后重新打开「PDF 翻译」。只关窗口或禁用再启用插件可能仍在使用旧后台。在右上角「服务设置」中查看状态或点击「重新检测」。已找到可用引擎时不会再提示安装，可以直接启动服务。

- Windows：文库与引擎位于 `%LOCALAPPDATA%\dsh-pdf2zh\`，Python 可执行文件位于 `engine-<上游版本>-<修订号>\.venv\Scripts\python.exe`。安装时先检查 DSH 自带的 Python，跳过无法加载 SSL、SQLite 或无法创建虚拟环境的解释器，再通过 `py.exe` 查找 3.12、3.13、3.11、3.10，最后尝试 `python.exe`、`python3.exe`。如果 DSH 升级移除了原来的 Python，可能需要修复引擎。若提示不支持平台，请确认使用的是本页的 `.tgz`，不要更改旧版清单或关闭 DSH 的平台检查。
- Linux 默认引擎根目录：`~/.local/share/dsh-pdf2zh/engine-<上游版本>-<适配修订号>/`。插件在此创建 `.venv`，不修改系统 Python。安装器依次查找 `python3.12`、`python3.13`、`python3.11`、`python3.10`、`python3`。找不到环境时，确认 DSH 的 `PATH` 中有相应解释器和 Git，安装后重启 DSH。
- 安装器只在点击安装后下载预编译的 Python 包，校验引擎安装包的 SHA-256，参见[锁定 PDFMathTranslate-next 版本及校验值](engine/upstream.json)，另有 [WebUI 依赖约束](engine/constraints.txt)，其余依赖由 pip 解析。安装器不读取用户的 pip 配置文件。若下载失败，请检查网络、磁盘空间及当前 Python / CPU 架构是否有可用的 wheel，然后点击「重试安装」。
- 原有源码链接安装仍可用：若插件实际位于含 DSH 适配的引擎仓库 `integrations/dsh/` 下，并且已有 `.venv`，则继续使用该引擎根目录。**不要同时启用两份插件**。切换到 Release 前，请先在旧插件中导入需要的历史译文，再停用旧插件；新版继续使用同一用户的文库，不会自动搜索其他仓库。

## 日常使用

- **开始翻译**：拖放、选择多个 PDF（每份不超过 100 MB），或从文库选择。直链仅接受客户端可直接读取的 HTTPS PDF；不携带凭据、不跟随跳转，跨域访问受限时请先下载。选好语言、模型、页码和输出，点击「开始翻译」。建议先试译第 1 页。自定义页码示例：`1-3,5`。
- **服务**：浏览、上传、导入及导出不启动 Python。点击翻译自动启动，也可以在右上角手动启动、停止或重启。首次启动可能下载字体和版面模型。默认空闲 15 分钟后停止，可改为 5/30/60 分钟或永不停止；有任务时不自动停机。只管理本插件创建的翻译进程。
- **模型**：点开「翻译模型」时刷新 DSH 文本模型列表，按提供商分组，可搜索提供商、显示名及模型 ID。`openai-codex` 下的「自动选择」取该提供商目录首项，不跟随当前聊天，也不会自动切换提供商。若未启用 Codex，直接选择其他提供商的模型即可。文库会记录实际提供商、模型、参数、耗时和引擎返回的 token 用量。不同提供商的同名模型不会混用翻译缓存。
- **并发与限速**：「高级设置」里可选单篇并发数（1–32，初始为 1）和每秒请求上限 QPS（1–32，初始跟随并发），同时适用于正文和术语提取。点击「设为默认」保存到本机文库，重启后仍生效；「恢复默认」也使用此值。已排队的任务和后续重试保留原参数。提高并发可能更快触发提供商限流。
- **翻译任务**：串行处理，显示阶段和进度。可切回聊天，完成后有应用内提示。可取消或重试。请保持 DSH 运行；退出或停用插件将中断未完成任务，下次不会自动重新提交。
- **我的文库**：搜索、筛选、切换卡片/列表。按内容哈希复用同一份 PDF，重复翻译前提示并保留旧版本。点击文档可查看版本、导出原文/单语 PDF/双语 PDF/术语表、打开目录、重命名或移入回收站。未提取出术语时不会生成 CSV。回收站可恢复或永久删除该文档及其所有版本。
- **导入历史译文**：在「我的文库」中主动点击并确认。仅从引擎根目录下的 `pdf2zh_files/<会话 ID>/` 复制能与原文匹配的译文和术语表，不移动、不删除、不调用模型。同一篇文章的不同会话保留为多个版本；重复导入跳过已导入的会话结果。
- **导出**：默认保存至下载目录的 `PDFMathTranslate/`。从「服务设置 → 译文和术语表导出目录 → 选择文件夹」更改，直接保存至所选本机文件夹，重启后保留。可恢复默认。仅影响之后导出的单语、双语 PDF 和术语表，不移动已有文件，不改变原文导出、文库或引擎位置。本机 DSH 需支持系统文件夹选择器（Linux 需有 Zenity 或 KDialog）。
- **重复导出**：若当前目录的同名文件或之前的编号副本内容相同，显示「文件已存在，未重复下载」和已有文件路径。内容不同才另存为 `_2` 等编号，不覆盖原文件。

### 本地数据

Windows 文库位于 `%LOCALAPPDATA%\dsh-pdf2zh\`，继承当前 Windows 用户目录的访问控制；Linux 文库位于 `~/.local/share/dsh-pdf2zh/`，仅当前 Linux 用户可访问。`library.db` 保存元数据和设置，`documents/<SHA-256>/` 保存原文、缩略图和 `translations/<任务 ID>/` 下的结果。缩略图使用可选的 `pdftoppm`（Poppler），不可用时显示文件图标。备份时请先退出 DSH，再复制整个文库目录。删除文库记录不会清理旧版文件、下载副本或翻译引擎的独立缓存。

### 连接与旧版 WebUI

插件通过 DSH Remote API 处理本地所有者的面板请求。翻译服务与宿主使用进程管道，翻译文本转到 `ctx.llm.stream()`，不调用智能体或工具。原生面板不监听 TCP 端口。同一用户请只启用一个插件实例。

- **Windows**：每次启动使用新的本机命名管道和随机会话令牌。仅从面板启动的翻译进程和旧版 WebUI 获得连接信息，不写入磁盘或命令行。不支持从独立终端手动连接 `--dsh`。
- **Linux**：同一 Linux 用户的进程也能访问 Unix 套接字。可用下列命令检查默认 Codex 目录或指定提供商的模型目录（不验证剩余额度）：

```sh
curl --fail --unix-socket "$HOME/.cache/pdf2zh-dsh/chat.sock" http://localhost/v1/models
curl --fail --unix-socket "$HOME/.cache/pdf2zh-dsh/chat.sock" http://localhost/v1/providers/senx/models
```

若无套接字，检查插件是否已启用，`~/.cache/pdf2zh-dsh` 归当前用户所有且权限为 `0700`。若无模型，检查对应提供商在 DSH 中的登录和模型路由。

右上角「服务设置 → 用默认浏览器打开旧版 WebUI」会检查并按需启动本机 Gradio，随后用系统默认浏览器打开 `http://127.0.0.1:7860/`。复用现有 DSH WebUI，不关闭外部启动的实例。旧版可在浏览器中直接下载。Linux 也可以在引擎根目录运行以下命令，`--dsh-provider` 默认为 `openai-codex`，可替换为已配置的提供商 ID：

```sh
.venv/bin/pdf2zh_next --gui --dsh --ui-lang zh --qps 1 --term-qps 1
.venv/bin/pdf2zh_next paper.pdf --dsh --dsh-provider openai-codex --dsh-model auto --pages 1 --lang-in en --lang-out zh-CN --qps 1 --term-qps 1
```

启用 DSH 的 WebUI 仅绑定本机，不支持 `--share`，请勿转发到公网。

## 开发与源码适配

[构建、跟进 PDFMathTranslate-next 和发布新版本](BUILD.md) · [引擎版本锁](engine/upstream.json)

```sh
# Linux，Node.js 24，Python 3.12，Git
npm ci --ignore-scripts
npm run build
npm test
python3 scripts/upstream.py check  # 只查询，不自动更新或安装
npm run package                   # 输出 dist/*.tgz 和 dist/SHA256SUMS
```

在插件源码仓库运行以上命令。只修改界面时，提交 `panel.jsx`、`panel.css` 和重新构建的 `client.js`，无需升级引擎。完整发布验证请运行 `npm run package -- --test-engine`。

## 许可

[AGPL-3.0-only](LICENSE)。本项目是社区插件，不是 DeepSeek 或 PDFMathTranslate-next 官方发行版。
