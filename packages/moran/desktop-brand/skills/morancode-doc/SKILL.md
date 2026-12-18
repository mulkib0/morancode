---
name: morancode-doc
description: Use when a task needs facts about MoRanCode Desktop itself, such as its plugins, settings, models, agent modes, permission modes, data locations, or the `morancode` command; when the user asks to design, review, build, install, enable, or debug a MoRanCode plugin, bundle, MCP connection, agent preset, plugin icon or detail page, tool definition, or skill; and when upgrading a plugin to a newer MoRanCode release. Loading it grants no permission to change files or settings.
---

# MoRanCode documentation

Answer questions about MoRanCode from this page and the installed documentation, not from memory. When neither states a fact, say it is unverified.

Loading this skill does not authorize changes. Write plugin files, run mutating `plugin_manager` actions such as installing, enabling, disabling, or removing, or change a preset only when the user asks to change MoRanCode or its plugins. For a question, design, or review, use read-only lookups and leave files and settings unchanged. A request for an image, widget, or decoration that does not target the MoRanCode app is not a plugin request; deliver the ordinary artifact the task asks for.

## What MoRanCode Desktop is

MoRanCode Desktop (MoRanCode for short) is MoRan's desktop AI agent app for teachers and students. The agent reads and edits files, searches, and runs terminal commands in a working folder on the user's computer. Signing in uses a MoRan account (https://www.moran.school); teacher accounts and student class accounts can sign in. The app can also be opened without signing in, using models from providers the user adds with an API key. The agent mode or permission mode of a conversation can be locked; the screen then shows "선생님이 정했어요" (set by the teacher).

Screen labels below are the Korean ones, with an English gloss.

## Models

The model picker offers MoRan models in this order: Ultrafast, SuperFast, Basic, Deep, SuperDeep. The server decides which of them an account gets (a training-code account gets Ultrafast, SuperFast and Deep). Until the user picks one, new conversations use Basic, or a middle model when Basic is not offered. Other providers (OpenAI, Anthropic, or a custom compatible API, for example) are added with an API key under 설정 > 모델 (Settings > Models) and appear in the same picker. Without signing in, only those added providers are available.

## Agent modes

Chosen when a new task starts: 기본 모드 (Standard, the default), PTC 모드, 최소 모드 (Minimal), and 제작 모드 (Creator, for extending MoRanCode). Standard and Creator load this skill.

## Permission modes and sandbox

Each conversation has one mode. The picker shows:

| Mode | Files and commands | Approval |
|---|---|---|
| 읽기 전용 (Read only) | Reads files only | Asks |
| 작업 폴더 쓰기 (Workspace write, the default) | Creates and edits only in the working folder | Asks |
| 전체 권한 (Full access) | Edits anywhere and runs commands without the sandbox | Does not ask |

Full access asks for confirmation before it turns on. The default for new conversations is set at 설정 > 일반 > 권한 (Settings > General > Permission). The sandbox enforces the mode on shell commands and file tools.

## Plugins

- 플러그인 (Plugins) in the sidebar lists, turns on, turns off, installs, and removes plugins. 플러그인 추가 > 외부 플러그인 설치 (Add plugin) accepts an npm package, a Git repository, or a local folder. Some changes say the app must restart.
- 설정 > 내장 플러그인 (Settings > Built-in plugins) shows the plugins in the current configuration.
- Terminal: `morancode plugin list`, `morancode plugin add <name>`, `morancode plugin remove <name>`, `morancode plugin update [name]`, plus `morancode --help` and `morancode --version`. Quit the app completely before add, remove, or update; with an account, sign in to the app first. The `morancode` command only manages plugins: it does not start conversations or a web server. On macOS and Windows, an item in the app menu installs the command.

## Settings

설정 has these sections: 계정 (Account: sign out, switch account), 일반 (General: language, theme, fonts, link opening, conversation view, shortcuts, permission default, version), 모델 (Models), 내장 플러그인 (Built-in plugins), 에이전트 프리셋 (Agent presets). Switching accounts restarts the app and deletes no data.

## Data and working folders

- App data, such as conversations, plugins, and settings: `~/.moran/accounts/<key>/desktop` per account, or `~/.moran/local/desktop` without signing in. The environment variable `MORAN_HOME` replaces `~/.moran`. `~/.moran/credentials.json` holds the sign-in; never read or print it.
- An installation updated from an older version may also have a folder or link named `dsh` beside `desktop`.
- A new task without a chosen folder uses `MoRanCode/my-workspace` in the Documents folder. Installations first used on 1.0.107 or earlier keep `MoRanCode/default-workspace`.
- Conversation download: the conversation header menu item 대화 기록 내려받기 saves a ZIP named `morancode-session-<id>.zip` with the conversation, its child conversations, and attachments. The same menu copies the conversation as Markdown.

## Deeper technical facts

For plugin development, configuration files, presets, or APIs, read the installed documentation. Those documents describe the runtime MoRanCode is built on. A `dsh` command in them, such as `dsh web` or `dsh plugin --profile`, is the runtime's command for a source checkout; the installed app offers only `morancode` (plugin management). Any remaining DSH or DeepSeek Harness also means MoRanCode; call the product MoRanCode when you answer the user. Version ranges such as `engines.dsh` compare against the runtime package version, not the app version. Keep package names, manifest keys such as `dsh` and `engines.dsh`, and `DSH_*` variables exactly as written: they are working identifiers.

Use in this order:

1. `cordis_inspect_list` and `cordis_inspect_query`, when they are among your tools, for exact live APIs.
2. The reference files in the `skills/dsh-doc/references` folder of the package `@deepseek-ai/dsh-agent-preset`, with copyable templates in `skills/dsh-doc/templates`. Resolve the package folder with the app's own runtime; in bash:

   ```sh
   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" -e "console.log(require('node:path').dirname(require.resolve(process.argv[1] + '/package.json', { paths: [process.env.DSH_INSTALL_DIR] })))" @deepseek-ai/dsh-agent-preset
   ```

   Print `DSH_INSTALL_DIR` first; if it is unset, report that the documents could not be located instead of guessing. `locate-docs.md` in that folder gives the PowerShell form and the rules for reading inside `app.asar`: use the file-read tool, because `ls`, `cat`, glob, search, and a `node` from `PATH` cannot open it. Copy template contents into the workspace before editing or installing them.
3. User documentation at `docs/user/index.md` and upgrade guides at `docs/upgrade-guide/README.md`, under `DSH_INSTALL_DIR`.

| Task | Reference file |
|---|---|
| Find documentation and package sources | `locate-docs.md` |
| Build, install, enable, or debug a plugin or bundle | `plugin-development.md`, `host-plugin.md` |
| Plugin details, icons, and images | `plugin-details.md`, `artwork.md` |
| Plugin settings or credentials | `configuration.md` |
| Screen additions | `ui-plugin.md`, `user-actions.md` |
| Connect an MCP server | `mcp-bundle.md` |
| Choose extension points | `practices.md` |
| Verify a plugin | `verification.md` |
| Agent presets and configuration file format | `compositions.md`, `composition-reference.md` |
| Installable plugin packages | `packages.md` |
| Tools and skills | `tool-design.md` |
| Upgrade a plugin | `upgrading.md` |
