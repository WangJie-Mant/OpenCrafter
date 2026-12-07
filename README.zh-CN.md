<div align="center">
  <img src="src-tauri/icons/icon.png" width="84" height="84" alt="OpenCrafter Logo" />

  <h1>OpenCrafter</h1>

  <p>
    <strong>开源、跨平台、本地优先的系统编程挑战桌面工作台</strong>
  </p>
  <p>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-AGPL--3.0-2ea44f?style=flat-square" alt="License: AGPL-3.0" />
    </a>
    <img src="https://img.shields.io/badge/Tauri-2.x-24c8db?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/Rust-Backend-dea584?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/TypeScript-Frontend-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-555555?style=flat-square" alt="Platforms" />
    <a href="https://linux.do"><img src="https://img.shields.io/badge/community-linux_do-blue" alt="linux-do" /></a>
  </p>


  <p>
    <a href="README.md">English</a> | <strong>简体中文</strong>
  </p>

  <p>
    <a href="#项目简介">项目简介</a> ·
    <a href="#与-codecrafters-的功能对照">功能对照</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#参与贡献">参与贡献</a> ·
    <a href="#开源协议">开源协议</a>
  </p>

  <br />

  <img src="docs/screenshots/workbench.png" alt="OpenCrafter 工作台界面" width="100%" />
</div>

<br />

## 项目简介

**OpenCrafter** 是一款基于 **Tauri + Rust + TypeScript + CodeMirror 6** 构建的本地编程挑战桌面应用。它直接发现并拉取 **CodeCrafters 公开 GitHub 组织**中的challenge、starter 模板与官方 Go tester，让你在本地**零订阅、离线优先**地完成「从零手写 Redis、HTTP Server、Shell、Git、SQLite、Interpreter」等系统级实战项目。

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>⚡ 一键本地跑测与彩色终端</strong><br />
      直接驱动官方 Go tester 并流式输出原生 ANSI 彩色日志，自动折叠构建前导信息
    </td>
    <td width="50%" valign="top">
      <strong>🧠 内置 IDE 与独立 LSP 支持</strong><br />
      内置 CodeMirror 6 编辑器，自动安装独立语言服务器
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>📦 隔离工具链，跨平台开箱即用</strong><br />
      按课程所选语言自动将运行时、依赖与扩展安装到工作区 <code>.tools/</code>，不污染系统全局环境；Windows 通过 WSL 无缝运行课程与测试。
    </td>
    <td width="50%" valign="top">
      <strong>🌐 多语言教程与本地隐私保护</strong><br />
      内置中/英界面，支持按关机器翻译（OpenAI 兼容接口 / 有道 / Google）
    </td>
  </tr>
</table>


---

## 与 CodeCrafters 的功能对照

| 功能维度 | CodeCrafters（官方平台） | OpenCrafter（本地工作台） |
| :--- | :--- | :--- |
| **使用模式与费用** | 托管式在线平台，进阶关卡与部分功能需付费订阅 | ✅ **完全免费开源**，所有编译、运行与测试均在本机完成 |
| **课程与测试源** | 官方托管的全量挑战与测试套件 | ✅ 直接从官方公开 GitHub 发现挑战，按固定提交拉取官方 starter 与 tester |
| **跑测体验** | `git push` 至远端仓库，等待云端容器返回结果 | ✅ **一键本地执行**，流式彩色终端即时反馈，无需频繁 push |
| **编辑与语言智能** | 需自行在本地编辑器配置开发环境与扩展 | ✅ 内置 CodeMirror 6 + 自动配置的独立 LSP，同时支持复用本机 VS Code |
| **语言工具链管理** | 云端预装；本地调试需自行安装各语言环境 | ✅ 按课程自动隔离安装工具链与依赖（Windows 自动衔接 WSL） |
| **中文教程与翻译** | 以英文原文为主 | ✅ 支持按关机器翻译，保留代码块并在本地缓存 |
| **离线练习** | 跑测需要联网 | ✅ 课程与工具链就绪后可**完全离线**编码与测试 |
| **代码与进度归属** | 托管在官方云端账号 | ✅ 全部源码、缓存、进度与密钥完全保留在用户本地目录 |
| **社区题解 / 代码评审** | ✅ 提供社区示例解答、AI Code Review 与排行榜 | — 专注纯粹的本地编码实战，不提供账号系统与社区题解 |

> [!NOTE]
> OpenCrafter 是独立的开源社区项目，与 CodeCrafters 官方无隶属关系。本仓库与安装包不包含任何上游课程内容，所有挑战定义、starter 与官方 tester 均由用户在本地直接从公开上游仓库获取。

---

## 快速开始

### 系统要求

| 平台 | 运行要求 |
| :--- | :--- |
| **macOS** | 原生工具链；从源码开发需安装 Xcode Command Line Tools。 |
| **Windows 10 / 11** | 需安装并初始化 [WSL](https://learn.microsoft.com/windows/wsl/install) Linux 发行版（界面使用 WebView2，课程工具链与测试在 WSL 内执行）。 |
| **Linux** | 原生工具链；桌面端需安装 WebKitGTK 4.1。 |

下载课程需要本机（或 WSL 内）具备 `git`、`curl` 以及可用的 GitHub SSH / HTTPS 访问权限。

### 从源码启动与打包

开发环境需要 **Rust**（含 `rustfmt`、`clippy`）与 **Node.js**（版本见 [`.nvmrc`](.nvmrc)），各平台桌面构建前置依赖详见 [Tauri 系统要求](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run desktop
npm run tauri -- build
```

#### 自定义工作区目录

可在 **设置 → 下载 → 课程下载目录** 中自由切换，或通过环境变量指定启动路径：

```sh
OPENCRAFTER_WORKSPACE="$PWD/courses" \
  src-tauri/target/release/bundle/macos/OpenCrafter.app/Contents/MacOS/opencrafter
```

#### 翻译服务与本地密钥存储

在 **设置 → 翻译服务** 可接入 OpenAI Chat Completions 兼容接口、有道智云或 Google Cloud Translation。API 密钥统一保存在当前用户的应用私有配置目录下的 `llm-secrets.json`（macOS / Linux 为仅当前用户可读写的 `0600` 权限，Windows 位于当前用户的 AppData 目录），与课程 Git 工作区完全隔离且不暴露给前端 WebView。

---

## 参与贡献

欢迎提交 Issue 与 Pull Request！无论是跨平台兼容修复、新语言工具链配方、界面体验改进还是文档与译文改进，都非常欢迎。

### 贡献步骤

1. **Fork 本仓库**，并从 `main` 分支拉出新分支（如 `feat/xxx` 或 `fix/xxx`）
2. 完成修改后，在本地运行完整格式整理与质量检查：

```sh
npm run format
npm run check
```

3. 确认检查全部通过后，提交清晰的 Commit 并创建 Pull Request

---

## 开源协议

本项目自有代码采用 **GNU Affero General Public License v3.0 ([AGPL-3.0](LICENSE))** 协议开源：

- 允许自由使用、学习、修改和分发本软件。
- 任何修改后的分发版本，或基于修改版本通过网络对外提供的在线服务，均须遵循 **AGPL-3.0** 条款公开对应的全部源代码，并保留原有版权与协议声明。
- 本软件按“现状”提供，不附带任何明示或暗示担保，完整条款请阅读 [LICENSE](LICENSE)。

本地下载的课程定义、starter 模板与官方 tester 分别适用其各自的上游开源协议与条款
