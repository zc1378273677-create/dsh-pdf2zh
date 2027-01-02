# dsh-pdf2zh · PDF 翻译

简体中文 · [English](README.en.md) · [交给 Agent 安装](#把这段话复制给你的-agent) · [手动安装](#手动安装) · [更多截图](#界面预览) · [发布记录](https://github.com/zc1378273677-create/dsh-pdf2zh/releases)

把 PDF 拖进 DeepSeek Harness（DSH）侧栏，选择模型和页码，即可导出**双语对照 PDF、单语 PDF 和 CSV 术语表**。原文和历次译文保存在本机文库。排版与翻译由 [PDFMathTranslate-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next) 提供。

**Windows x64 / Linux** · [预发行版 v0.6.0-rc.2](https://github.com/zc1378273677-create/dsh-pdf2zh/releases/tag/v0.6.0-rc.2)

> **隐私与费用**：无需另填 API Key，插件不会读取或复制 OAuth 凭证。翻译时，DSH 会把文档片段发给所选模型的提供商，可能消耗账号额度。请先确认文档可以外发。

![开始翻译：拖入 PDF，选择语言、模型、页码和输出格式（演示数据）](screenshots/translate.png)

## 把这段话复制给你的 Agent

点击代码块右上角的复制按钮，把整段发给能操作你电脑的 Agent。只想自己安装？直接看[手动安装](#手动安装)。

```text
请帮我在本机 DeepSeek Harness（DSH）安装并验证「PDF 翻译」插件和翻译引擎。
只从以下仓库的 Releases 获取插件：
https://github.com/zc1378273677-create/dsh-pdf2zh

1. 确认操作系统和当前 DSH 配置（desktop 或 web）。不确定就先问我，不要覆盖同名插件。
2. Windows x64 和 Linux 都使用预发行版 v0.6.0-rc.2。其他系统请先停止并告诉我。
   不要降级已安装的版本。
3. 下载对应版本的 .tgz，用同一发行页的 SHA256SUMS 校验后安装并启用。不要关闭证书验证。
4. 检查 Python。安装引擎无需 Git。Windows 优先用 DSH 自带的 Python，不修改注册表。
   如需安装系统软件或重启 DSH，先问我。复用可用的引擎，否则在「PDF 翻译」中安装。
   保留宿主配置的源，否则用「自动选择」。下载失败时问我是否切换华为云或清华大学。
5. 检查侧栏入口和引擎状态，告诉我哪些已验证、哪些还需要我点击。
   不要打开我的 PDF、调用模型或输出密钥。报错时隐藏用户名、路径和账号信息。
```

## 界面预览

以下均为演示数据。点击图片查看大图。

| 我的文库 · 查找原文和译文 | 翻译任务 · 查看进度和结果 |
| :---: | :---: |
| [![文库中的示例文档、页数和翻译状态](screenshots/library.png)](screenshots/library.png) | [![按文档聚合任务并折叠历史记录](screenshots/tasks.png)](screenshots/tasks.png) |

**v0.6.0-rc.2 预发行版**已内置适配好的引擎主包，无需 Git。可自动检测下载源、自定义导出目录。重复导出同一份译文时，直接显示已有文件的位置。

| 服务设置 · 下载源和导出目录 | 文档详情 · 原文、译文和术语表 |
| :---: | :---: |
| [![服务设置中的自动选源和示例导出目录](screenshots/setup-rc.png)](screenshots/setup-rc.png) | [![独立导出原文、译文与术语表](screenshots/export-rc.png)](screenshots/export-rc.png) |

## 手动安装

在 DSH 桌面端打开「插件 → 添加插件」，粘贴下方链接，安装并启用。升级后请从系统托盘完全退出并重启 DSH。

**Windows x64 / Linux · 预发行版 v0.6.0-rc.2**

```text
https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.6.0-rc.2/dsh-pdf2zh-0.6.0-rc.2.tgz
```

> 链接填在「添加插件」的插件地址栏，安装源保留默认值。若 pnpm 11.7.0 重装时提示 `ERR_PNPM_MISSING_TARBALL_INTEGRITY`，可在上方链接末尾追加 `?download=retry1.tgz` 后重新添加，以重新获取同一附件。不要删除 DSH 的锁文件或关闭校验。

1. **准备环境**：使用支持 `node:sqlite` 和面板的本机 DSH，配置文本模型，预留至少 3 GB 空间。需要 Python 3.10–3.13（推荐 3.12，含 `venv` 和 `ensurepip`）。
   - **Windows**：无需 Git。插件优先检测 DSH 自带的 Python，不用改注册表。只有找不到可用环境时才需另装 [Python 3.12 x64](https://www.python.org/downloads/windows/)。安装新软件后重启 DSH。
   - **Linux**：部分发行版需另装 `python3-venv`。使用私有 Python 时，建议将其真实的 `bin` 目录加入启动 DSH 的环境变量 `PATH`，再完全退出并重启 DSH。仅在终端临时修改 `PATH` 不会影响已运行的桌面进程。
2. **安装引擎**：打开「PDF 翻译」，可勾选安装后启动服务并预下载资源（冷启动约 337 MB），再点击「安装翻译引擎」。默认在首次启动时下载，预下载不提交翻译任务。已有兼容引擎无需重装。默认会自动检测依赖下载源；也可手动选择华为云、中国科大、清华大学、阿里云或 PyPI。若已设置 `PIP_INDEX_URL`，默认尊重宿主配置。
3. **试译一页**：选择允许外发的 PDF，设置目标语言和模型，选「第 1 页」后开始翻译。首次启动可能下载字体和版面模型。完成后在「翻译任务」或「我的文库」导出结果。

> **安装提示**：使用本仓库的 `.tgz`，不要安装 Source code 压缩包。若添加插件时遇到证书错误，可用浏览器下载并校验 `.tgz`，再用本地路径添加，不要关闭证书验证。另一个同名项目提供的是 `pdf2zh` 工具，请勿装到同一 DSH 配置中。

### Windows x64 / Linux 预发行版 v0.6.0-rc.2 · 安装详情

[查看安装按钮](screenshots/install.png)

插件随附已适配的 PDFMathTranslate-next 主包。点击安装后会先核对主包 SHA-256，再联网下载第三方依赖，在独立环境中安装并验证导入。无需安装 Git 或手动打补丁。请保持 DSH 运行。仅浏览文库、上传或导出文件不需要安装引擎。

使用 `dsh web` 的用户也可执行以下命令，然后重启对应的宿主。`web` 与桌面端不是同一个配置，桌面端请使用上面的插件页面。

```sh
dsh plugin --profile web add https://github.com/zc1378273677-create/dsh-pdf2zh/releases/download/v0.6.0-rc.2/dsh-pdf2zh-0.6.0-rc.2.tgz
```

#### 下载源和安装进度

- **依赖下载**：点击安装后，「自动选择」并行检查 5 个公开索引是否有指定版本的 Gradio，并读取各自 wheel 开头的 32 KiB。选用最先通过检测的源，约 6 秒内都未通过则回退到 PyPI。只使用一个源，不改系统配置。宿主已配置 `PIP_INDEX_URL` 时默认使用「宿主默认」；手动指定或使用宿主源时不探测其他索引。pip 超时 120 秒，最多重试 5 次。
- **首次启动**：BabelDOC 缺失的字符映射、字体和版面模型独立选源。按资源类别检测 ModelScope、HF Mirror、GitHub、Hugging Face 中可用的地址，最多同时下载 4 个文件，逐个核对 SHA3-256。失败时换源，重试时跳过已校验的文件。面板显示来源、下载速度和进度；已知总量时按字节计算，并在有速度数据时估算剩余时间。分词器缓存仍由上游管理。
- [下载进度](screenshots/download-progress.png)显示**当前文件**的下载量、总大小和百分比，切换文件时重新计数。旧版 pip、小文件或总量未知时只显示能获取的包名、已下载量或缓存状态。[安装进度](screenshots/install-progress.png)按实际安装的包数统计，之后验证引擎。已有兼容引擎无需重装。

#### 安装位置与排错

**看不到安装按钮？** 如果从旧版切换到 v0.6.0-rc.2，请先保存工作，从系统托盘完全退出 DSH，然后重新打开「PDF 翻译」。只关窗口或禁用再启用插件可能仍在使用旧后台。在右上角「服务设置」中查看状态或点击「重新检测」。已找到可用引擎时不会再提示安装，可以直接启动服务。

- Windows：文库与引擎位于 `%LOCALAPPDATA%\dsh-pdf2zh\`，Python 可执行文件位于 `engine-<上游版本>-<修订号>\.venv\Scripts\python.exe`。安装时先检查 DSH 自带的 Python，跳过无法加载 SSL、SQLite 或无法创建虚拟环境的解释器，再通过 `py.exe` 查找 3.12、3.13、3.11、3.10，最后尝试 `python.exe`、`python3.exe`。如果 DSH 升级移除了原来的 Python，可能需要修复引擎。若提示不支持平台，请确认使用的是本页的 `.tgz`，不要更改旧版清单或关闭 DSH 的平台检查。
- Linux 默认引擎根目录：`~/.local/share/dsh-pdf2zh/engine-<上游版本>-<适配修订号>/`。插件在此创建 `.venv`，不修改系统 Python。安装器依次查找 `python3.12`、`python3.13`、`python3.11`、`python3.10`，再检查 DSH 主运行时的 `dependencies/python/bin`，最后尝试 `python3`。找不到环境时，确认 DSH 的 `PATH` 中有相应解释器，安装后重启 DSH。
- 安装器只在点击安装后下载预编译的 Python 包，校验引擎安装包的 SHA-256，参见[上游版本、原包与补丁校验值](engine/upstream.json)，另有 [WebUI 依赖约束](engine/constraints.txt)，其余依赖由 pip 解析。安装器不读取用户的 pip 配置文件。若下载失败，请检查网络、磁盘空间及当前 Python / CPU 架构是否有可用的 wheel，然后点击「重试安装」。
- 原有源码链接安装仍可用：若插件实际位于含 DSH 适配的引擎仓库 `integrations/dsh/` 下，并且已有 `.venv`，则继续使用该引擎根目录。**不要同时启用两份插件**。切换到 Release 前，请先在旧插件中导入需要的历史译文，再停用旧插件；新版继续使用同一用户的文库，不会自动搜索其他仓库。

**反馈问题时**，请注明系统、DSH 版本、插件版本以及失败步骤。截图只截插件面板，遮住用户名、本机路径、模型账号和真实文件名。请勿附上密钥、登录链接、原始日志或私人 PDF。

## 日常使用

- **开始翻译**：拖放、选择多个 PDF（每份不超过 100 MB），或从文库选择。直链仅接受客户端可直接读取的 HTTPS PDF；不携带凭据、不跟随跳转，跨域访问受限时请先下载。选好语言、模型、页码和输出，点击「开始翻译」。建议先试译第 1 页。自定义页码示例：`1-3,5`。
- **引擎自检**：进入「服务设置 → 引擎自检」。与「重新检测」只刷新安装状态不同，自检会启动独立的 Python 进程并加载翻译模块，限时 30 秒，不预热排版资源、不调用模型。通过不代表模型、排版或导出已验证。
- **修复引擎**：若插件管理的引擎无法启动 Python 或加载模块，停止翻译服务并退出旧版 WebUI，在「服务设置 → 引擎自检」失败后选择「修复引擎 → 确认备份并重装」。至少预留 3 GB。安装器在引擎目录的 `.backup-*` 中保留原 `.venv` 和 `.ready`，不自动清除备份。中途中断可重试安装；如需回退，完全退出 DSH，移开新环境及标记后将备份中的两项移回原位。不要直接在备份目录运行虚拟环境。
- **手动备份后重装**：若自检反复失败，先确认基础 Python 可用。仅对插件安装的引擎，完全退出 DSH 和旧版 WebUI 后，在对应的 `engine-…` 目录内将 `.venv` 和 `.ready` 分别改名为未使用的备份名。不要移动文库、整个引擎目录或 `.dsh-pdf2zh` 标记。重启 DSH，重新安装并自检。若需恢复，退出 DSH，将新环境和标记另行移开，再将原备份改回原名。
- **服务**：浏览、上传、导入及导出不启动 Python。点击翻译自动启动，也可以在右上角手动启动、停止或重启。首次启动可能下载字体和版面模型。默认空闲 15 分钟后停止，可改为 5/30/60 分钟或永不停止；有任务时不自动停机。只管理本插件创建的翻译进程。
- **模型**：点开「翻译模型」时刷新 DSH 文本模型列表，按提供商分组，可搜索提供商、显示名及模型 ID。`openai-codex` 下的「自动选择」取该提供商目录首项，不跟随当前聊天，也不会自动切换提供商。若未启用 Codex，直接选择其他提供商的模型即可。文库会记录实际提供商、模型、参数、耗时和引擎返回的 token 用量。不同提供商的同名模型不会混用翻译缓存。
- **并发与限速**：「高级设置」里可选单篇并发数（1–32，初始为 1）和每秒请求上限 QPS（1–32，初始跟随并发），同时适用于正文和术语提取。点击「设为默认」保存到本机文库，重启后仍生效；「恢复默认」也使用此值。已排队的任务和后续重试保留原参数。提高并发可能更快触发提供商限流。
- **开始翻译**：上传或从文库多选（每批最多 100 篇）。相同文档、提供商、模型、语言、页码及相关排版选项下，已有文件满足所选输出时可直接查看。并发、QPS 不影响匹配。排队中仍可查看匹配译文，不会重复入队。混合批次默认跳过匹配项；重译须确认，可能再次消耗额度。未生成的术语表不算已有文件。
- **翻译任务**：按文档分组，支持搜索与状态筛选。重译先回填设置，不会立即调用模型。清理仅移除失败或取消记录，不删除译文。任务依次执行，退出 DSH 后不会自动重提。
- **我的文库**：搜索、筛选、切换卡片/列表。按内容哈希复用同一份 PDF，相同配置和可用输出仅展示最新版本，旧文件保留。若所有译文 PDF 都不可用，会标记「译文缺失」。点击文档可查看版本、导出原文/单语 PDF/双语 PDF/术语表、打开目录、重命名或移入回收站。未提取出术语时不会生成 CSV。回收站可恢复或永久删除该文档及其所有版本。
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
curl --fail --unix-socket "$HOME/.cache/pdf2zh-dsh/chat.sock" http://localhost/v1/providers/deepseek/models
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
