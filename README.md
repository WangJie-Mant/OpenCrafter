# AutoCrafter

AutoCrafter 是一个独立的本地编程挑战桌面应用。它从 CodeCrafters 的官方 GitHub 组织发现公开挑战，并使用官方 starter 和 tester 在本地练习。每门挑战按上游定义提供自己的语言选项，源码和进度按课程与语言组合保存。

## 启动

准备 macOS、Xcode Command Line Tools（`xcode-select --install`）、Rust 和 Node.js。开发默认使用 `.nvmrc` 指定的 Node.js 24。首次获取上游仓库需要可用的 GitHub SSH 登录态，具体见 [GitHub SSH 配置文档](https://docs.github.com/en/authentication/connecting-to-github-with-ssh)。

```sh
npm ci
npm run desktop
```

点击顶部 **Courses** 打开课程管理。**Challenges** 按挑战名搜索，例如 `sqlite` 或 `interpreter`。搜索使用 GitHub 仓库列表，缓存六小时，也可点击 **Refresh GitHub** 立即刷新。离线时仍可使用缓存、已经检查过的挑战和内置的 Redis、HTTP Server、grep、Shell、Git。

点击 **Check languages** 读取该课程的定义、文件列表与 tester 的关卡定义。检查通过后，选择语言并点击 **Download**。仅此时会通过 GitHub SSH 下载选中的课程仓库与 tester。每个下载的工作区使用检查时的提交。尚未下载的课程可以用 **Check latest** 重新检查已发布版本。

**Language tracks** 按已确认支持的语言筛选挑战。对新发现的挑战，可以在列表中检查它是否支持所选语言。想从语法开始，可以参考 [A Tour of Go 源码](https://github.com/golang/website/tree/master/tour) 或 [Rustlings](https://github.com/rust-lang/rustlings)。

通过 **Downloaded** 或 **Removed** 管理工作区。在 **Downloaded** 列表也可以一次移除同一课程的全部已下载语言。移除会把练习文件移到当前 Workspace 的 `.removed-courses/`，保留本地进度。

在课程管理的 **Workspace** 区域点 **Change folder** 选择存放课程的根目录。设置会跨重启保存。**Use default** 回到该启动方式的默认目录。不同根目录各自保留课程和进度。

自动安装支持有公开课程定义、可运行的编译版 starter 和标准 Go tester 的挑战。未发布 tester 或采用其他布局的仓库会显示原因。对于有多个语言的挑战，检查会列出各自可用的 starter，并标出缺少启动脚本、入口文件或工具链定义的语言。

脚本校验下载的提交和 Go 工具链的归档校验和。测试前检查所需工具，并按已有项目清单与锁文件准备依赖。Shell 与 grep 的特殊行为通过 Go overlay 适配，tester 的仓库文件保持原样。Rust、Python、JavaScript 等语言所需的 Cargo、`uv`、Node.js 等系统工具由使用者安装。通过 nvm 配置 Node.js 的开发者可以从已加载 Node.js 的终端启动应用。

左侧可浏览基础关卡和扩展。选择关卡后编辑入口文件，或者用 **+** 在入口所在的目录创建源码文件。**Run tests** 会保存编辑、编译官方 tester，并运行当前关卡和前置关卡。左下角可以打开当前课程的源码目录。进度存放在 `.build/<课程>-<语言>-progress.json`，已有的 Redis Go 源码和进度会自动复用。

## 终端与打包

```sh
./test-redis.sh          # 第一关
./test-redis.sh rg2      # 第一关和 PING
node scripts/test-course.mjs http-server javascript at4
npm run tauri -- build --bundles app
```

开发启动以仓库根目录为默认 Workspace，打包版以 macOS 的应用数据目录为默认 Workspace。已保存的目录选择优先。也可以从仓库根目录启动打包版，把当前目录指定为默认 Workspace：

```sh
AUTOCRAFTER_WORKSPACE="$PWD" \
  src-tauri/target/release/bundle/macos/AutoCrafter.app/Contents/MacOS/autocrafter
```

## 项目结构

- [courses/catalog.json](courses/catalog.json) 提供离线可用的初始课程。使用 `npm run catalog:generate` 按 [courses/sources.json](courses/sources.json) 重新生成它。
- [src-tauri/src/upstream.rs](src-tauri/src/upstream.rs) 读取官方 GitHub 目录，在工作区的 `.autocrafter/` 保存检查结果。
- [scripts/setup-course.sh](scripts/setup-course.sh) 下载固定提交并准备 starter。[scripts/course-tools.sh](scripts/course-tools.sh) 检查工具链并准备项目依赖。
- [scripts/run-course.sh](scripts/run-course.sh) 构建并运行官方 tester。
- [src-tauri/](src-tauri/) 提供工作区文件读写、测试输出和进度保存。[src/](src/) 提供桌面界面。
- [go-learning/](go-learning/README.md) 包含独立的 Go 语法练习，可用 `go test` 运行。

## 开发检查

本地检查需要 Rust 的 `rustfmt` 和 `clippy` 组件、ShellCheck（`brew install shellcheck`）及 Go 1.27。Go 检查优先使用项目内 `.tools/go`，也可以使用 PATH 中的 Go。

```sh
npm ci
npm run check        # 校验格式、运行 lint、构建前端并运行测试
npm run lint         # 单独运行静态检查
npm run format       # 格式化前端、项目配置和 Rust
```

`lint:js` 使用 ESLint，`lint:css` 使用 Stylelint，`lint:rust` 使用 Clippy，`lint:shell` 使用 ShellCheck，`lint:go` 检查 `gofmt` 和 `go vet`。这些命令可以单独运行，例如 `npm run lint:rust`。GitHub Actions 在推送和 PR 上运行同一条 `npm run check`。

可在开发环境运行一次联网集成测试。它要求 GitHub SSH 可用，并在独立的临时工作区验证新发现的 SQLite 与 Interpreter。

```sh
cargo test --manifest-path src-tauri/Cargo.toml --locked discovers_and_runs_public_go_starters -- --ignored --nocapture
```

Go 基础练习中的 TODO 由学习者完成，开发检查对这些练习运行静态检查。需要验证 Redis 官方 tester 时，运行 `./test-redis.sh`。全新 starter 要先按第一关说明实现端口监听，tester 才会通过。

## 许可证

AutoCrafter 的自有代码使用 [MIT 许可证](LICENSE)。课程、starter 与 tester 在本地从上游获取，适用各自的上游条款。项目通过官方 tester 的本地入口运行测试，源码仓库和应用包仅包含 AutoCrafter 自身的集成代码及其常规依赖。 [CodeCrafters Redis 课程](https://github.com/codecrafters-io/build-your-own-redis) · [Redis tester](https://github.com/codecrafters-io/redis-tester)
