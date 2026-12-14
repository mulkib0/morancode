@echo off
rem MoRan: launcher based on the upstream dsh.cmd; it starts MoRanCode Desktop.exe (MORAN_WINDOWS_EXECUTABLE in scripts/moran-app.mjs).
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\..\..\..\MoRanCode Desktop.exe" --expose-internals "%~dp0..\moran-cli.js" %*
exit /b %errorlevel%
