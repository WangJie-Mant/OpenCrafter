<div align="center">
  <img src="src-tauri/icons/icon.png" width="84" height="84" alt="OpenCrafter Logo" />

  <h1>OpenCrafter</h1>

  <p>
    <strong>An open-source, cross-platform, local-first desktop workbench for systems programming challenges</strong>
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
    <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="#overview">Overview</a> ·
    <a href="#comparison-with-codecrafters">Comparison</a> ·
    <a href="#getting-started">Getting Started</a> ·
    <a href="#contributing">Contributing</a> ·
    <a href="#license">License</a>
  </p>

  <br />

  <img src="docs/screenshots/workbench-en.png" alt="OpenCrafter Workbench" width="100%" />
</div>

<br />

## Overview

**OpenCrafter** is a local desktop workbench for programming challenges built with **Tauri + Rust + TypeScript + CodeMirror 6**. It discovers and fetches public challenges, starter templates, and official Go testers directly from the **public CodeCrafters GitHub organization**, letting you build systems projects from scratch—like Redis, an HTTP Server, a Shell, Git, SQLite, or an Interpreter—**locally, offline-first, and without a subscription**.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>⚡ One-Click Local Tests & Colored Terminal</strong><br />
      Runs <strong>official Go testers</strong> locally with streamed native ANSI color output
    </td>
    <td width="50%" valign="top">
      <strong>🧠 Built-in IDE & Standalone LSP</strong><br />
      Powered by <strong>CodeMirror 6</strong> with automatic standalone language server setup
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>📦 Isolated Toolchains, Cross-Platform</strong><br />
      Automatically installs per-language runtimes, dependencies, and extensions into the workspace's <code>.tools/</code> without polluting global paths. Windows seamlessly runs challenges via WSL.
    </td>
    <td width="50%" valign="top">
      <strong>🌐 Multilingual Docs & Local Privacy</strong><br />
      Built-in English & Simplified Chinese UI and per-stage machine translation (OpenAI-compatible / Youdao / Google). API keys stay in a <strong>private local file</strong> and are never exposed to the frontend.
    </td>
  </tr>
</table>


---

## Comparison with CodeCrafters

| Feature | CodeCrafters (Official Platform) | OpenCrafter (Local Workbench) |
| :--- | :--- | :--- |
| **Model & Pricing** | Hosted online platform; advanced stages and features require a paid subscription | ✅ **100% free & open source**; all builds, runs, and tests execute on your machine |
| **Challenges & Testers** | Full hosted catalog and test suites maintained by CodeCrafters | ✅ Discovers public challenges on GitHub and pins official starters & Go testers locally |
| **Test Workflow** | `git push` to a remote repository and wait for cloud containers | ✅ **One-click local execution** with instant streamed ANSI output—no repeated pushes |
| **Editor & Language Intelligence** | Bring your own editor and configure toolchains/LSP manually | ✅ Built-in CodeMirror 6 + automatic standalone LSP, plus optional VS Code reuse |
| **Toolchain Management** | Preinstalled in cloud containers; local debugging requires manual setup | ✅ Isolated per-course toolchains and dependencies (auto-bridged via WSL on Windows) |
| **Multilingual Translation** | Primarily English instructions | ✅ Per-stage machine translation preserving code blocks with local caching |
| **Offline Practice** | Running tests requires an internet connection | ✅ **Fully offline** coding and testing once a course and its toolchain are prepared |
| **Code & Progress Ownership** | Stored in your hosted cloud account | ✅ All source code, caches, progress, and keys stay in your local directories |
| **Community Solutions / Reviews** | ✅ Community code examples, AI code reviews, and leaderboards | — Focused on pure local hands-on coding; no accounts or community solutions |

> [!NOTE]
> OpenCrafter is an independent open-source project and is not affiliated with CodeCrafters. This repository and its distributed binaries do not bundle any upstream course content; all challenge definitions, starters, and official testers are fetched directly from public upstream repositories on your machine.

---

## Getting Started

### Requirements

| Platform | Requirements |
| :--- | :--- |
| **macOS** | Native toolchain; building from source requires Xcode Command Line Tools. |
| **Windows 10 / 11** | An installed and initialized [WSL](https://learn.microsoft.com/windows/wsl/install) Linux distribution (desktop UI uses WebView2; course toolchains and tests run inside WSL). |
| **Linux** | Native toolchain; desktop app requires WebKitGTK 4.1. |

Downloading courses requires `git`, `curl`, and working GitHub SSH or HTTPS access on your host (or inside WSL on Windows).

### Build & Run from Source

Development requires **Rust** (with `rustfmt` and `clippy`) and **Node.js** (see [`.nvmrc`](.nvmrc)). Refer to the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for platform build dependencies.

```sh
npm ci
npm run desktop
npm run tauri -- build
```

#### Custom Workspace Directory

Switch where courses are stored anytime under **Settings → Downloads → Course download directory**, or launch with an environment variable:

```sh
OPENCRAFTER_WORKSPACE="$PWD/courses" \
  src-tauri/target/release/bundle/macos/OpenCrafter.app/Contents/MacOS/opencrafter
```

#### Translation Providers & Local Secret Storage

Configure OpenAI Chat Completions–compatible endpoints, Youdao Translate, or Google Cloud Translation under **Settings → Translation**. API keys are stored locally in `llm-secrets.json` inside the current user's private application config directory (`0600` owner-only permissions on macOS/Linux; user-private AppData on Windows), completely isolated from course Git workspaces and never exposed to the frontend WebView.

---

## Contributing

Issues and Pull Requests are welcome! Cross-platform fixes, new language toolchain recipes, editor/UX refinements, and documentation or translation improvements are all appreciated.

### How to Contribute

1. **Fork this repository** and create a new branch from `main` (e.g. `feat/xxx` or `fix/xxx`).
2. After making your changes, run the full formatter and check suite locally:

```sh
npm run format
npm run check
```

3. Once all checks pass, commit with a clear message and open a Pull Request.

---

## License

OpenCrafter's own source code is licensed under the **GNU Affero General Public License v3.0 ([AGPL-3.0](LICENSE))**:

- You are free to use, study, modify, and distribute this software.
- Any modified distribution—or any network service that makes a modified version available to users—must also release its full corresponding source code under **AGPL-3.0**, preserving copyright and license notices.
- This software is provided "as is", without warranty of any kind. See [LICENSE](LICENSE) for full terms.

Locally fetched course definitions, starter templates, and official testers remain governed by their respective upstream licenses and terms.
