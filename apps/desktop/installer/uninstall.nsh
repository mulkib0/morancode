; Electron user data and updater downloads leave with the application; the MoRanCode home is never touched.
!include FileFunc.nsh
Var UnTarget
Var UnHome

; The helper refuses unsafe roots, the installation and the MoRanCode home, and never descends into reparse points;
; a locked file leaves residue and never fails the uninstall. customCheckAppRunning extracts window-frame.dll first.
Function un.RemoveData
  System::Call '$PLUGINSDIR\window-frame.dll::UninstallRemoveData(w "$UnTarget", w "$INSTDIR", w "$UnHome") ?c'
FunctionEnd

; MoRan: remove HKCU\Software\Classes\morancode (registered by app.setAsDefaultProtocolClient(MORAN_URL_SCHEME))
; only when it still points to this uninstalled executable (or legacy <=1.0.150 executable).
!macro un.DeleteProtocolIfMatches Executable
  StrCpy $1 '"$4\${Executable}"'
  StrLen $2 $1
  StrCpy $3 $0 $2
  ${If} $3 == $1
    DeleteRegKey HKCU "Software\Classes\morancode"
  ${Else}
    StrCpy $1 "$4\${Executable}"
    StrLen $2 $1
    StrCpy $3 $0 $2
    ${If} $3 == $1
      StrCpy $3 $0 1 $2
      ${If} $3 == ""
      ${OrIf} $3 == " "
        DeleteRegKey HKCU "Software\Classes\morancode"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

Function un.CleanProtocol
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  ClearErrors
  ReadRegStr $0 HKCU "Software\Classes\morancode\shell\open\command" ""
  ${IfNot} ${Errors}
  ${AndIf} $0 != ""
    StrCpy $4 "$INSTDIR"
    StrCpy $3 $4 1 -1
    ${If} $3 == "\"
      StrCpy $4 $4 -1
    ${EndIf}
    !insertmacro un.DeleteProtocolIfMatches "${APP_EXECUTABLE_FILENAME}"
    !ifdef APP_EXECUTABLE_FILENAME
      !if "${APP_EXECUTABLE_FILENAME}" == "MoRanCode.exe"
        !insertmacro un.DeleteProtocolIfMatches "MoRanCode Desktop.exe"
      !endif
    !endif
  ${EndIf}
  ClearErrors
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function un.CleanData
  ${If} ${isUpdated}
    Return
  ${EndIf}
  ; The installer runs an older uninstaller with /KEEP_APP_DATA when replacing it from another directory.
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${IfNot} ${Errors}
    Return
  ${EndIf}
  ; Only a DSH_HOME published as a Windows environment variable is visible here.
  ReadEnvStr $UnHome DSH_HOME
  ClearErrors
  StrCpy $UnTarget "$APPDATA\${PRODUCT_FILENAME}"
  Call un.RemoveData
  !ifdef APP_PACKAGE_NAME
    ; Electron derives user data from the package name; a scoped name nests it one directory deeper.
    StrCpy $UnTarget "$APPDATA\${APP_PACKAGE_NAME}"
    Call un.RemoveData
    System::Call '$PLUGINSDIR\window-frame.dll::UninstallRemoveEmptyParents(w "$UnTarget", w "$APPDATA") ?c'
  !endif
  StrCpy $UnTarget "$LOCALAPPDATA\${DSH_UPDATER_CACHE_NAME}"
  Call un.RemoveData
  !ifdef PRODUCT_FILENAME
    !if "${PRODUCT_FILENAME}" == "MoRanCode"
      ; MoRan: remove legacy Electron userData and updater cache from versions before 1.0.151.
      StrCpy $UnTarget "$APPDATA\MoRanCode Desktop"
      Call un.RemoveData
      StrCpy $UnTarget "$APPDATA\morancode-desktop"
      Call un.RemoveData
      StrCpy $UnTarget "$LOCALAPPDATA\morancode-desktop-updater"
      Call un.RemoveData
    !endif
  !endif
  Call un.CleanProtocol
FunctionEnd
