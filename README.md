# AutoCrafter

AutoCrafter 是一个独立的本地编程挑战桌面应用。它从 CodeCrafters 的官方 GitHub 组织发现公开挑战，并使用官方 starter 和 tester 在本地练习。每门挑战按上游定义提供自己的语言选项，源码和进度按课程与语言组合保存。

## 启动

开发需要 Rust 和 Node.js，Node.js 默认版本见 `.nvmrc`。各平台的桌面构建环境见 [Tauri 系统要求](https://v2.tauri.app/start/prerequisites/)。

| 系统 | 运行课程 |
| --- | --- |
| macOS | 使用原生工具链。开发需要 Xcode Command Line Tools。 |
| Windows 10/11 | 安装并启动 [WSL](https://learn.microsoft.com/windows/wsl/install) 的 Linux 发行版。桌面应用使用 WebView2，课程安装和测试使用 WSL。 |
| Linux | 使用原生工具链。桌面应用需要 WebKitGTK 4.1，保存 API 密钥需要已运行并解锁的 Secret Service。 |

运行环境需要 Git 和 curl，应用会在下载课程时配置所选语言的工具链。Windows 上，请在 WSL 中准备 Git、curl 和 [GitHub SSH](https://docs.github.com/en/authentication/connecting-to-github-with-ssh)。默认使用 WSL 的默认发行版。课程放在 `\\wsl.localhost\发行版名\…` 时，应用使用该路径对应的发行版；也可以选 Windows 本地盘上的文件夹。首次使用 WSL 前，请先完成发行版的用户初始化。

```sh
npm ci
npm run desktop
```

点击顶部 **Courses** 打开课程管理。**Challenges** 按挑战名搜索，例如 `sqlite` 或 `interpreter`。搜索使用 GitHub 仓库列表，缓存六小时，也可点击 **Refresh GitHub** 立即刷新。离线时仍可使用缓存、已经检查过的挑战和内置的 Redis、HTTP Server、grep、Shell、Git。

点击 **Check languages** 读取该课程的定义、文件列表与 tester 的关卡定义。检查通过后，选择语言并点击 **Download**。仅此时会通过 GitHub SSH 下载选中的课程仓库与 tester。每个下载的工作区使用检查时的提交。尚未下载的课程可以用 **Check latest** 重新检查已发布版本。

**Language tracks** 按已确认支持的语言筛选挑战。对新发现的挑战，可以在列表中检查它是否支持所选语言。想从语法开始，可以参考 [A Tour of Go 源码](https://github.com/golang/website/tree/master/tour) 或 [Rustlings](https://github.com/rust-lang/rustlings)。

通过 **Downloaded** 或 **Removed** 管理工作区。在 **Downloaded** 列表也可以一次移除同一课程的全部已下载语言。移除会把练习文件移到当前 Workspace 的 `.removed-courses/`，保留本地进度。

在 **设置 → 下载 → 课程下载目录** 选择存放课程的文件夹。设置跨重启保存，新下载使用所选位置，之前的课程和进度仍可通过切回原目录打开。**恢复默认** 会选回当前平台的默认目录。

## 教程语言

在 **设置 → 通用 → 语言 → 课程语言** 选择跟随界面、English 或简体中文。切换后，AutoCrafter 会检查已下载课程的译文，并在有来源时下载缺失的译文包。每关可独立回退到英文原文。选择课程语言不会改变用于练习的编程语言。

CodeCrafters 的公开课程通常提供英文正文。可以在 **译文来源** 配置提供社区译文包的 HTTPS 目录。应用会请求 `<来源>/zh-CN/<课程 ID>/<课程提交 SHA>.json`，例如下面的文件。译文使用上游关卡 ID，`title` 可省略，`markdown` 可保留上游的语言专属模板段落。

```json
{
  "locale": "zh-CN",
  "course": "redis",
  "revision": "7d715ab7545cfa7b9d294fe769625407e4f5a50e",
  "stages": {
    "jm1": {
      "title": "监听端口",
      "markdown": "在本关实现一个监听 TCP 6379 端口的服务端。"
    }
  }
}
```

支持部分关卡译文。也可以将同样的文件放入课程下载目录下的 `.autocrafter/translations/zh-CN/<课程 ID>/<课程提交 SHA>.json` 供离线读取。若固定的上游提交提供 `stage_descriptions/zh-CN/<关卡文件名>.md`，应用会优先读取它。

### 使用翻译服务

1. 打开 **设置 → 翻译服务 → 添加服务商**，选择接口类型并填写对应的凭据。应用会预填官方端点，远程端点使用 HTTPS。
   - **有道智云翻译**需要开通批量翻译服务并绑定到应用，填写应用 ID 和应用密钥。[有道批量翻译 API 文档](https://ai.youdao.com/DOCSIRMA/html/trans/api/plwbfy/index.html)
   - **Google Cloud Translation（基础版）**需要在启用 Cloud Translation API 并开通结算的项目中创建 API Key。[Google Cloud Translation 配置指南](https://docs.cloud.google.com/translate/docs/setup)
   - **OpenAI Chat Completions**需要填写兼容端点基址和 API 密钥，再点击 **获取模型**。也可以手动输入对话模型 ID。无需鉴权的本地端点（如 `http://localhost:11434/v1`）可将密钥留空。
2. 保存服务商，在 **文档翻译** 下选择它，再点击 **保存用途**。选择 OpenAI Chat Completions 时还需要选择模型。
3. 将课程语言设为简体中文。在使用英文原文的关卡点击 **翻译本关**。已有机器译文的关卡可以点击 **重新翻译**，用当前服务商翻译英文原文。应用只在点击翻译时发送关卡标题和可翻译正文。代码块、行内代码与链接地址保留在本地。

有道和 Google Cloud Translation 批量翻译正文，OpenAI Chat Completions 继续使用流式请求。应用在收齐并校验译文后更新关卡正文。请求失败时会显示可用的错误信息，并遮盖回显的已配置密钥。

API 密钥保存在系统的凭据库中，分别使用 macOS 钥匙串、Windows 凭据管理器和 Linux Secret Service。应用配置只记录凭据引用，跨系统复制设置时需要在目标系统重新输入密钥。翻译完成后，正文会立即显示，并尝试缓存到课程下载目录下的 `.autocrafter/machine-translations/`。缓存按关卡、课程版本与编程语言复用，已有官方及社区译文优先显示。

自动安装支持有公开课程定义、可运行的编译版 starter 和标准 Go tester 的挑战。未发布 tester 或采用其他布局的仓库会显示原因。对于有多个语言的挑战，检查会列出各自可用的 starter，并标出缺少启动脚本、入口文件或工具链定义的语言。

脚本校验下载的提交和 Go 工具链的归档校验和。测试前检查所需工具，并按已有项目清单与锁文件准备依赖。Shell 与 grep 的特殊行为通过 Go overlay 适配，tester 的仓库文件保持原样。

左侧可浏览基础关卡和扩展。选择关卡后编辑入口文件，或者用 **+** 在入口所在的目录创建源码文件。**Run tests** 会保存编辑、编译官方 tester，并运行当前关卡和前置关卡。左下角可以打开当前课程的源码目录。进度存放在下载目录的 `.build/<课程>-<语言>-progress.json`，已有的 Redis Go 源码和进度会自动复用。

切换关卡时，左侧更新为该关的教程，右侧继续编辑当前文件，保留未保存的修改。

下载课程时，AutoCrafter 会检查所选语言的运行时和语言服务器，并把缺失的工具安装到下载目录的 `.tools/`。已下载的课程可以通过 **配置环境** 重试。语言服务器提供自动补全、悬停文档、参数提示、诊断和 **F12** 跳转，具体功能取决于服务器。跨文件跳转支持编辑器文件标签所列的源码。

受支持的语言、启动命令和安装配方见 [toolchains.json](catalog/toolchains.json)。macOS 和 Linux 使用本地工具链，Windows 在课程所用的 WSL 发行版里安装和运行工具。系统编译器、原生库或特定平台的发行包缺失时，下载的课程仍可打开，配置日志会显示失败原因。

AutoCrafter 的安装包只含扩展 ID 和获取逻辑。配置课程语言时，应用优先复用本机 VS Code 已安装的扩展，其余扩展通过 CLI 安装到下载目录的专用配置。缺少 VS Code 或 CLI 安装失败时，应用会从 [Open VSX](https://open-vsx.org/) 获取并校验对应平台的 VSIX。rust-analyzer 还可回退到 [官方 GitHub Releases](https://github.com/rust-lang/rust-analyzer/releases)。扩展包只缓存在下载目录的 `.tools/vscode/`，安装 VS Code 后可以从课程管理选择 **在 VS Code 打开**，直接安装缓存的包。AutoCrafter 编辑器始终通过独立的语言服务器提供 LSP 功能。

同一课程下载目录内，使用相同扩展 ID 的课程共享扩展、缓存和专用 VS Code 配置。移除课程时，可以勾选清理已无其他课程使用的应用安装扩展及缓存。个人 VS Code 扩展和缺少安装来源记录的旧扩展会保留。JavaScript 和 TypeScript 复用 VS Code 内置的语言支持。[VS Code CLI 文档](https://code.visualstudio.com/docs/configure/command-line)

## 终端与打包

```sh
./test-redis.sh          # 第一关
./test-redis.sh rg2      # 第一关和 PING
node scripts/test-course.mjs http-server javascript at4
```

Windows 上在 WSL 中使用 Linux Node.js 运行课程 CLI。构建桌面应用使用 `npm run tauri -- build`，平台默认产物分别为 macOS `.app`、Windows NSIS 安装程序及 Linux DEB 和 AppImage。

开发启动默认使用仓库下的 `courses/`，其中保存下载的 starter、tester、译文和进度，整个目录由 Git 忽略。macOS 默认使用 `.app` 同级的 `courses/`，Windows 默认使用可执行文件同级的 `courses/`，Linux 默认使用应用数据目录下的 `courses/`。安装目录需要额外写权限时，可以在设置中选择可写目录。已保存的目录选择优先。也可以通过环境变量指定默认目录：

```sh
AUTOCRAFTER_WORKSPACE="$PWD/courses" \
  src-tauri/target/release/bundle/macos/AutoCrafter.app/Contents/MacOS/autocrafter
```

## 项目结构

- [catalog/catalog.json](catalog/catalog.json) 提供离线可用的初始课程。使用 `npm run catalog:generate` 按 [catalog/sources.json](catalog/sources.json) 重新生成它。
- [src-tauri/src/upstream.rs](src-tauri/src/upstream.rs) 读取官方 GitHub 目录，在工作区的 `.autocrafter/` 保存检查结果。
- [scripts/setup-course.sh](scripts/setup-course.sh) 下载固定提交并准备 starter。[scripts/setup-environment.sh](scripts/setup-environment.sh) 配置工具链和语言服务器。[scripts/course-tools.sh](scripts/course-tools.sh) 加载工作区环境并准备项目依赖。
- [scripts/run-course.sh](scripts/run-course.sh) 构建并运行官方 tester。
- [src-tauri/](src-tauri/) 提供工作区文件读写、测试输出和进度保存。[src/](src/) 提供桌面界面。
- [go-learning/](go-learning/README.md) 包含独立的 Go 语法练习，可用 `go test` 运行。

## 开发检查

本地检查需要 Rust 的 `rustfmt` 和 `clippy` 组件、ShellCheck（`brew install shellcheck`）及 Go 1.27。Go 检查优先使用项目内 `courses/.tools/go`，也可以使用 PATH 中的 Go。

```sh
npm ci
npm run check        # 校验格式、运行 lint、构建前端并运行测试
npm run lint         # 单独运行静态检查
npm run format       # 格式化前端、项目配置和 Rust
```

`lint:js` 使用 ESLint，`lint:css` 使用 Stylelint，`lint:rust` 使用 Clippy，`lint:shell` 使用 ShellCheck，`lint:go` 检查 `gofmt` 和 `go vet`。这些命令可以单独运行，例如 `npm run lint:rust`。GitHub Actions 在推送和 PR 上检查 macOS、Windows 和 Linux。Windows 作业运行前端构建和原生 Rust 检查与测试。课程 Shell 脚本由 macOS 和 Linux 作业检查。

可在开发环境运行一次联网集成测试。它要求 GitHub SSH 可用，并在独立的临时工作区验证新发现的 SQLite 与 Interpreter。

```sh
cargo test --manifest-path src-tauri/Cargo.toml --locked discovers_and_runs_public_go_starters -- --ignored --nocapture
```

Go 基础练习中的 TODO 由学习者完成，开发检查对这些练习运行静态检查。需要验证 Redis 官方 tester 时，运行 `./test-redis.sh`。全新 starter 要先按第一关说明实现端口监听，tester 才会通过。

## 许可证

AutoCrafter 的自有代码使用 [MIT 许可证](LICENSE)。课程、starter 与 tester 在本地从上游获取，适用各自的上游条款。项目通过官方 tester 的本地入口运行测试，源码仓库和应用包仅包含 AutoCrafter 自身的集成代码及其常规依赖。 [CodeCrafters Redis 课程](https://github.com/codecrafters-io/build-your-own-redis) · [Redis tester](https://github.com/codecrafters-io/redis-tester)
