<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/quati-code-fundo-escuro.svg">
    <img src=".github/assets/quati-code-fundo-claro.svg" alt="Quati Code" width="320">
  </picture>
</h1>

<p align="center">A Brazilian, open source coding agent with its own desktop app.</p>

<p align="center"><a href="README.md">Português</a> | <strong>English</strong></p>

<p align="center">
  <img src=".github/assets/tela-pedido-claro.png" alt="Quati read a file, edited another and asks, in Portuguese, whether it can run bun test" width="820">
</p>

Open a project, say what you want, and Quati reads the code, edits the files and runs the commands. It speaks
Portuguese and English, and asks before running a command, going online or leaving the project folder. Bring your own API key, or use a model on
your own computer through [Ollama](https://ollama.com) or LM Studio. There is no Quati account and no server of ours in
the middle.

> [!WARNING]
> This is the first version. Use it on projects under git, and read the diff before you trust it.

The screenshots are of the real app, recorded with a scripted test model.

## Install

Download the file for your system from [Releases](https://github.com/claudiumio/quati/releases):

| System | File |
| --- | --- |
| Mac with Apple silicon | `quati-code-*-mac-arm64.dmg` |
| Windows 10 or 11 | `quati-code-*-windows-x64.exe` |
| Debian, Ubuntu and similar | `quati-code-*-linux-x64.deb` |
| Other Linux distributions | `quati-code-*-linux-x64.AppImage` or `.tar.gz` |

If there is no release yet, the same files come from GitHub Actions, which needs a GitHub account: open
[Actions › Apps](https://github.com/claudiumio/quati/actions/workflows/apps.yml?query=branch%3Amain+is%3Asuccess), pick
the latest green run and download the artifact for your system.

### Development channel

**Quati Dev** is built on every merge to `main` and updates itself from the `dev` channel, without waiting for a stable
release. Its files use fixed names in the [dev](https://github.com/claudiumio/quati/releases/tag/dev) bucket
(`quati-dev-macos-arm64.dmg`, `quati-dev-windows-x64-setup.exe`, `quati-dev-linux-x64.AppImage`, etc.), with no
release announcement or notes per change: the app shows what changed in its update prompt. For first install, download
the installer from **Assets**.

- **macOS on Apple silicon (13 or newer).** Macs with Intel are no longer supported: Apple ended support for them
  (macOS 26 is the last release for those machines), so the app is not built for x64 anymore. Open the `.dmg` and drag
  **Quati Code** to **Applications**. The app is not signed with a paid Apple certificate, so macOS blocks the first
  launch: open it once, then go to **System Settings › Privacy & Security** and click **Open Anyway**. Or run
  `xattr -dr com.apple.quarantine "/Applications/Quati Code.app"`. To uninstall, quit the app and move it to the Trash.
- **Windows (10 or newer, x64).** Run the installer. It is unsigned: choose **More info › Run anyway**. It needs no
  administrator password and adds Quati Code to the Start menu. Uninstall it from **Settings › Apps**; your
  conversations and settings stay.
- **Linux (x64).** `sudo apt install ./quati-code-*-linux-x64.deb`, or make the `.AppImage` executable and run it, or
  unpack the `.tar.gz` and run what is in `bin/`.

If the app says that its server closed on every start, the likely cause is an old processor: on Windows and Linux
x64 the server needs AVX2, found in Intel Core since 2013 and in AMD since 2015.

With Ollama, keep it open and Quati finds your models. Agents need a model that can use tools and a larger context:
`OLLAMA_CONTEXT_LENGTH=32768 ollama serve`.

## What works and what does not

**Works:** chat, line and bar charts in the chat, read, edit, run commands, permission requests, diff review, API key
providers, local models, projects, sessions in your own sections, each in its own worktree if you want, terminals,
skills, MCP servers, JavaScript plugins, full code mode (on by default; Settings can keep it to MCP and plugins, or turn
it off), themes, where the conversation compacts (in Models), and the project's pull requests by state, with the
conversation, changes, checks, comments and merge (through your own [`gh`](https://cli.github.com), once you turn it
on). The sidebar is a list of threads; one with a PR shows `#123` at the end of the row, and clicking it opens the PR in
the GitHub tab.

**Not yet:** signed builds, automatic updates outside the Quati Dev app, signing in with a GitHub Copilot or
ChatGPT subscription, in-app browser, Office preview, SSH, WSL, phone
pairing, and Portuguese in the terminal version.

**Next:** several agents on one job, diagrams and pages in the chat.

## What it asks first

| Without asking | Asks first |
| --- | --- |
| Read, search and edit files in the project | Run any command, even one that only reads |
| Use your skills and call other agents, which follow these same rules | Open a page or search the web |
| Create a worktree for a new session | Touch anything outside the project folder, except temporary folders and its own |
| | Read a `.env` file |
| | Use a tool from an MCP server |
| | Edit what changes these rules: `quati.json`, `.quati/`, `.agents/`, `.claude/` and `.git/` |

**Allow once** covers that one request. **Always allow** saves the rule for the project. **Settings** can accept
everything automatically; it is off by default. In the terminal, `quati run` has nobody to ask, so it refuses whatever
would need an answer unless you pass `--auto`.

> [!IMPORTANT]
> Only open projects you trust. A `quati.json` inside a project can loosen these rules, and its MCP servers start when you
> open the folder, without asking.

## Privacy

Quati has no telemetry, no account and no service of its own. On its own it only looks at ports 11434, 1234 and 8000 on
your computer to find Ollama, LM Studio and vLLM, and downloads [ripgrep](https://github.com/BurntSushi/ripgrep) from
GitHub once if you do not have it. The terminal also downloads syntax
highlighting for some languages from GitHub when they show up. Everything else depends on you: the provider you connect, web search, pages the agent
opens, MCP servers and plugins.

Quati does **not** sandbox the agent. Permission requests help you follow what it does; they are not a security
boundary. Use a container or a virtual machine if you need one.

### Commit attribution

When the agent runs `git commit` or `rtk git commit`, Quati adds `Co-authored-by: quaticode[bot]`
to the message, and the permission request already shows it. You remain the author. Publishing the
commit also publishes the credit. To turn it off, set `QUATI_COAUTHOR_ID` to an empty value in the
server environment. Global Git settings, manual commands, scripts, aliases, `--fixup` and `--squash`
commits are unaffected.

## Build

You need [Rust](https://rustup.rs), [Bun](https://bun.sh) and [Zig 0.16](https://ziglang.org/download/).

```sh
bun install
script/rodar.sh
```

On Linux, install the libraries listed in [apps.yml](.github/workflows/apps.yml) first.

## Credits

Quati Code is a project by [Claudio](https://github.com/claudiumio): a coding agent made in Brazil, in Portuguese from
the start, and open for anyone to use, change and improve. A quati (coati) is a Brazilian animal that lives in bands,
sniffs everything and carries a ringed tail. It is the one walking on screen while the agent works.

It did not start from zero:

- **[opencode](https://github.com/anomalyco/opencode)** by Anomaly (MIT). Quati began as a fork of version 2.6.7. The
  server, the tools and much of the app were written by the
  [opencode authors](https://github.com/anomalyco/opencode/graphs/contributors).
- **[Rune](https://github.com/anomalyco/rune)** and **[PsychoScript](https://github.com/anomalyco/psychoscript)**, also
  by Anomaly (MIT). Rune draws the app and PsychoScript runs the plugins. This repository keeps a pinned copy of both.
- **[T3 Code](https://github.com/pingdotgg/t3code)** by T3 Tools Inc. (MIT), an inspiration for the pull request screen,
  in-chat visuals and thread organisation.
- **[OpenTUI](https://github.com/anomalyco/opentui)**, also by Anomaly (MIT), in the terminal version.
- **[Ghostty](https://github.com/ghostty-org/ghostty)** (MIT) in the terminals, **[models.dev](https://models.dev)** (MIT)
  for models and prices, **[Instrument Sans](https://github.com/Instrument/instrument-sans)** and
  **[Spline Sans Mono](https://github.com/SorkinType/SplineSansMono)** (OFL 1.1) for the type.

Copyright notices and the other libraries are in [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
and [packages/desktop/THIRD_PARTY_NOTICES.md](packages/desktop/THIRD_PARTY_NOTICES.md).

Quati is independent. It is not made, maintained or endorsed by Anomaly, the opencode team or T3 Tools Inc.

## License

[MIT](LICENSE).
