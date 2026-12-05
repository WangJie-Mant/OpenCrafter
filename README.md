# AutoCrafter

AutoCrafter 是一个独立的本地编程挑战桌面应用。课程库目前包含 **Build your own Redis** 和 **Build your own HTTP server**，可选 Go、Python 或 JavaScript，共 138 个基础及扩展关卡。每个课程和语言的组合都有自己的源码与进度。

## 启动

准备 macOS、Xcode Command Line Tools（`xcode-select --install`）、Rust 和 Node.js。开发默认使用 `.nvmrc` 指定的 Node.js 24。首次获取上游仓库需要可用的 GitHub SSH 登录态，具体见 [GitHub SSH 配置文档](https://docs.github.com/en/authentication/connecting-to-github-with-ssh)。

```sh
npm ci
npm run desktop
```

点击左上角课程名称打开 **Course library**，选择课程和语言。首次进入组合时点击 **Download course**。安装脚本通过 SSH 获取固定版本的课程和 tester，并校验 tester 所用的 Go 工具链。Python starter 需要 `uv`（`brew install uv`），JavaScript starter 需要 PATH 中的 Node.js。使用 nvm 的开发者可以从已经加载 Node.js 的终端启动应用。

左侧 **Stage track** 可以切换基础关卡和扩展。选择关卡后编辑 `app/main.*`，或者用 **+** 创建源码文件。**Run tests** 会保存编辑、编译官方 tester，并运行当前关卡和前置关卡。左下角可以打开当前工作区目录。进度存放在 `.build/<课程>-<语言>-progress.json`，已有的 Redis Go 源码和进度会自动复用。

## 终端与打包

```sh
./test-redis.sh          # 第一关
./test-redis.sh rg2      # 第一关和 PING
node scripts/test-course.mjs http-server javascript at4
npm run tauri -- build --bundles app
```

开发启动使用仓库根目录作为工作区。打包后的应用默认使用 macOS 的应用数据目录。要让打包版使用当前仓库里的练习，从仓库根目录运行：

```sh
AUTOCRAFTER_WORKSPACE="$PWD" \
  src-tauri/target/release/bundle/macos/AutoCrafter.app/Contents/MacOS/autocrafter
```

## 项目结构

- [courses/sources.json](courses/sources.json) 固定上游仓库、版本和扩展依赖。[courses/catalog.json](courses/catalog.json) 是应用内置课程目录，使用 `npm run catalog:generate` 从对应版本的本地上游仓库生成。
- [scripts/setup-course.sh](scripts/setup-course.sh) 准备工具链和 starter。
- [scripts/run-course.sh](scripts/run-course.sh) 构建并运行官方 tester。
- [src-tauri/](src-tauri/) 提供工作区文件读写、测试输出和进度保存。[src/](src/) 提供桌面界面。
- [go-learning/](go-learning/README.md) 包含独立的 Go 语法练习，可用 `go test` 运行。

## 开发检查

本地检查需要 Rust 的 `rustfmt` 和 `clippy` 组件、ShellCheck（`brew install shellcheck`）及 Go 1.27。Go 检查优先使用项目内 `.tools/go`，也可以使用 PATH 中的 Go。

```sh
npm ci
npm run check        # 校验格式、运行 lint、构建前端并运行 Rust 测试
npm run lint         # 单独运行静态检查
npm run format       # 格式化前端、项目配置和 Rust
```

`lint:js` 使用 ESLint，`lint:css` 使用 Stylelint，`lint:rust` 使用 Clippy，`lint:shell` 使用 ShellCheck，`lint:go` 检查 `gofmt` 和 `go vet`。这些命令可以单独运行，例如 `npm run lint:rust`。GitHub Actions 在推送和 PR 上运行同一条 `npm run check`。

Go 基础练习中的 TODO 由学习者完成，开发检查对这些练习运行静态检查。需要验证 Redis 官方 tester 时，运行 `./test-redis.sh`。全新 starter 要先按第一关说明实现端口监听，tester 才会通过。

## 许可证

AutoCrafter 的自有代码使用 [MIT 许可证](LICENSE)。课程、starter 与 tester 在本地从上游获取，适用各自的上游条款。项目通过官方 tester 的本地入口运行测试，源码仓库和应用包仅包含 AutoCrafter 自身的集成代码及其常规依赖。 [CodeCrafters Redis 课程](https://github.com/codecrafters-io/build-your-own-redis) · [Redis tester](https://github.com/codecrafters-io/redis-tester)
