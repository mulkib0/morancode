# 卸载 MoRanCode

[English](desktop-uninstall-cleanup.md) | 中文

本指南介绍如何在 macOS 或 Windows 上卸载 MoRanCode。清理本地数据是可选操作。

## 1. 卸载应用

先结束终端中正在运行的 `morancode` 命令。如果曾通过应用安装 `morancode` 命令，请先在应用菜单中选择 **管理 morancode 命令… → 移除**（韩语界面：**morancode 명령 관리… → 제거**）。此操作移除应用的命令注册，即 macOS 上的 `/usr/local/bin/morancode` 或 Windows 上的 `PATH` 条目，不改动其他命令安装。

如果也要移除 MoRan 登录信息，请在卸载前到“设置 → 账号”（설정 → 계정）中退出登录。退出登录会请求服务器结束该登录，并删除本地登录文件。本机上共用该文件的其他 MoRan 工具（如 MoRan CLI）也会一并退出登录。对话记录会保留。

退出 MoRanCode，然后按所在平台的方式卸载：

- **macOS：** 在 Finder 的“应用程序”中删除 `MoRanCode`。
- **Windows：** 在 Windows 11 的“设置 → 应用 → 已安装的应用”，或“控制面板 → 程序 → 程序和功能”中卸载 **MoRanCode**。

卸载应用会保留对话记录、插件、设置、登录信息和工作文件夹。

## 2. 清理本地数据

此步骤为可选操作。如果需要清理本地数据，请选择下方对应平台的脚本，在 macOS 的终端或 Windows 的 PowerShell 中粘贴运行。

脚本会为本机上的每个账户以及免登录使用永久删除以下内容：

- 应用数据，包括对话记录、插件、设置和缓存：`~/.moran/accounts/<key>/desktop` 和 `~/.moran/local/desktop`，以及旧版本在它们旁边留下的 `dsh` 文件夹或链接。
- 让应用免登录打开的标记：`~/.moran/desktop-local-start.json`。
- macOS 上的窗口数据、日志和窗口偏好设置：`~/Library/Application Support/morancode`、`~/Library/Logs/MoRanCode` 和 `~/Library/Preferences/school.moran.morancode.plist`（以及 1.0.151 之前版本留下的 `morancode-desktop` / `MoRanCode Desktop` 文件夹）。
- Windows 上的窗口数据和更新下载：`%APPDATA%` 与 `%LOCALAPPDATA%` 下的 `morancode` 文件夹，以及 `%APPDATA%\MoRanCode`（以及 1.0.151 之前版本留下的 `morancode-desktop` / `MoRanCode Desktop` / `morancode-desktop-updater` 文件夹）。

删除的对话记录无法恢复。运行脚本前，请在对话标题栏菜单中用 **대화 기록 내려받기**（下载对话记录）下载要保留的对话，并确认本机上其他人的账户不再需要其中的对话。如果设置了 `MORAN_HOME`，请把脚本中的 `~/.moran` 换成该文件夹。

脚本会保留登录文件 `~/.moran/credentials.json`、`~/.moran` 中 MoRan 工具共用的其他文件，以及工作文件夹。如需移除，请看下一步。

Windows 卸载程序通常会删除脚本中列出的 `%APPDATA%` 和 `%LOCALAPPDATA%` 文件夹，但不会改动 `~/.moran`。若卸载时有文件残留或保留了应用数据，脚本也会清理这些文件夹。

::: code-group

```sh [macOS]
sh -c '
moran="$HOME/.moran"
for parent in "$moran/local" "$moran"/accounts/*; do
  rm -rf -- "$parent/dsh" "$parent/desktop"
done
rm -rf -- \
  "$moran/desktop-local-start.json" \
  "$HOME/Library/Application Support/morancode" \
  "$HOME/Library/Logs/MoRanCode" \
  "$HOME/Library/Application Support/morancode-desktop" \
  "$HOME/Library/Logs/MoRanCode Desktop" \
  "$HOME/Library/Preferences/school.moran.morancode.plist"
'
```

```powershell [Windows]
$ErrorActionPreference = 'Stop'
$moran = Join-Path $env:USERPROFILE '.moran'
$parents = @(Join-Path $moran 'local')
$accounts = Join-Path $moran 'accounts'
if (Test-Path -LiteralPath $accounts) {
    $parents += @(Get-ChildItem -LiteralPath $accounts -Directory -Force | ForEach-Object { $_.FullName })
}
$targets = @()
foreach ($parent in $parents) {
    # The older dsh entry may be a junction to desktop; remove it first, as a link.
    $targets += (Join-Path $parent 'dsh'), (Join-Path $parent 'desktop')
}
$targets += @(
    (Join-Path $moran 'desktop-local-start.json'),
    (Join-Path $env:APPDATA 'morancode'),
    (Join-Path $env:APPDATA 'MoRanCode'),
    (Join-Path $env:LOCALAPPDATA 'morancode-updater'),
    # Legacy paths from versions before 1.0.151.
    (Join-Path $env:APPDATA 'morancode-desktop'),
    (Join-Path $env:APPDATA 'MoRanCode Desktop'),
    (Join-Path $env:LOCALAPPDATA 'morancode-desktop-updater')
)
foreach ($path in $targets) {
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($null -eq $item) { continue }
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        $item.Delete()
    } else {
        Remove-Item -LiteralPath $path -Recurse -Force
    }
}
```

:::

## 3. 移除登录信息和工作文件夹

此步骤为可选操作，没有脚本，因为这些文件可能在 MoRanCode 之外也有用。

- **登录信息：** 如果卸载前没有退出登录，请删除 `~/.moran/credentials.json`（Windows 上为 `%USERPROFILE%\.moran\credentials.json`）。本机上使用该文件的其他 MoRan 工具（如 MoRan CLI）也会一并退出登录。删除文件不会在服务器上结束该登录；在应用中退出登录才会。
- **工作文件夹：** 智能体创建或编辑的文件会留在原处。未选择文件夹的新任务使用“文稿”（Documents）文件夹中的 `MoRanCode/my-workspace`；如果首次使用的是 1.0.107 或更早版本，则为 `MoRanCode/default-workspace`。删除前请打开它并检查内容。为任务选择的文件夹属于你自己，应用和本指南的步骤都不会删除它们。

## 4. 验证清理结果

如果运行了清理脚本，请在重新安装前确认脚本中列出的路径已不存在。如果脚本报错，请解决错误后重跑脚本，再次检查所有列出的路径。Windows 脚本会在首次报错时停止，后续路径可能仍未清理。
