# Uninstall MoRanCode

English | [中文](desktop-uninstall-cleanup.zh.md)

Use this guide to uninstall MoRanCode on macOS or Windows. Local data cleanup is optional.

## 1. Uninstall the app

Finish any `morancode` commands running in a terminal. If you installed the `morancode` command through the app, first select **Manage morancode Command… → Remove** (Korean: **morancode 명령 관리… → 제거**) in the application menu. This removes the app's command registration, `/usr/local/bin/morancode` on macOS or the `PATH` entry on Windows, and leaves other command installations unchanged.

To remove your MoRan sign-in as well, sign out under Settings → Account (설정 → 계정) before uninstalling. Signing out asks the server to end the sign-in and deletes the local sign-in file. Other MoRan tools on this computer that share that file, such as the MoRan CLI, are signed out too. Conversations are kept.

Quit MoRanCode, then uninstall it using your platform's procedure:

- **macOS:** Delete `MoRanCode` from Applications in Finder.
- **Windows:** Uninstall **MoRanCode** through Settings → Apps → Installed apps on Windows 11, or Control Panel → Programs → Programs and Features.

Uninstalling the app keeps conversations, plugins, settings, the sign-in, and working folders.

## 2. Clean up local data

This step is optional. If you want to clean up local data, select the script for your platform below, then paste and run it in Terminal on macOS or PowerShell on Windows.

The scripts permanently delete the following for every account on this computer and for use without signing in:

- App data, including conversations, plugins, settings, and caches: `~/.moran/accounts/<key>/desktop` and `~/.moran/local/desktop`, plus the `dsh` folder or link next to each, left by older versions.
- The marker that opens the app without signing in: `~/.moran/desktop-local-start.json`.
- Window data, logs, and window preferences on macOS: `~/Library/Application Support/morancode`, `~/Library/Logs/MoRanCode`, and `~/Library/Preferences/school.moran.morancode.plist` (plus legacy `morancode-desktop` / `MoRanCode Desktop` folders from versions before 1.0.151).
- Window data and updater downloads on Windows: the `morancode` folders under `%APPDATA%` and `%LOCALAPPDATA%`, and `%APPDATA%\MoRanCode` (plus legacy `morancode-desktop` / `MoRanCode Desktop` / `morancode-desktop-updater` folders from versions before 1.0.151).

Deleted conversations cannot be recovered. Before running a script, download any conversation you want to keep with **대화 기록 내려받기** (Download conversation) in the conversation header menu, and make sure no one else's account on this computer still needs its conversations. If you set `MORAN_HOME`, replace `~/.moran` in the script with that folder.

The scripts keep the sign-in file `~/.moran/credentials.json`, the other files in `~/.moran` that MoRan tools share, and working folders. See the next step to remove them.

On Windows, the uninstaller normally removes the `%APPDATA%` and `%LOCALAPPDATA%` folders listed in the script but never touches `~/.moran`. The script also handles those folders if uninstallation left files behind or kept app data.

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

## 3. Remove the sign-in and working folders

This step is optional and has no script, because these files may matter outside MoRanCode.

- **Sign-in:** If you did not sign out before uninstalling, delete `~/.moran/credentials.json` (`%USERPROFILE%\.moran\credentials.json` on Windows). Other MoRan tools on this computer that use this file, such as the MoRan CLI, are signed out too. Deleting the file does not end the sign-in on the server; signing out in the app does.
- **Working folders:** Files the agent created or edited stay where they are. A new task without a chosen folder uses `MoRanCode/my-workspace` in your Documents folder, or `MoRanCode/default-workspace` if you first used the app on version 1.0.107 or earlier. Open it and check its contents before deleting it. Folders you chose for tasks belong to you; neither the app nor these steps delete them.

## 4. Verify cleanup

If you ran a cleanup script, confirm before reinstalling that the paths listed in it no longer exist. If the script reports an error, resolve it, rerun the script, and check all listed paths again. The Windows script stops at the first error, so later paths may remain.
