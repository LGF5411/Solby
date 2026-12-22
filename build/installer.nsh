; Solby installer additions (electron-builder NSIS, per-user install).
; 1. Registers Solby as a browser, so Windows lists it in Settings > Apps > Default apps.
;    It does not take over links or files: the person chooses Solby there (Solby's menu opens that page).
; 2. Makes silent updates calm: the new version is unpacked next to the old one first and then swapped in
;    by renaming, so Solby.exe is missing for a moment only, never for the whole unpacking. If Solby was
;    opened again meanwhile, the update leaves without touching anything and waits for the next close.

!include "getProcessInfo.nsh"   ; the stock check needs these two once customCheckAppRunning is defined
Var pid
!ifndef BUILD_UNINSTALLER
  Var solbyStage                ; folder with the unpacked new version, "" = usual flow
!endif

; Always "only for me": no page about all users, so updates never need an administrator.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Every Solby process runs Solby.exe, and Windows does not let a running program be opened for writing.
; Waits until nobody runs it; result "1" = still running after _TRIES half-seconds.
!macro solbyBusy _TRIES _RESULT
  Push $0
  Push $1
  StrCpy ${_RESULT} "0"
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    StrCpy $1 0
    ${do}
      ClearErrors
      FileOpen $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${ifNot} ${Errors}
        FileClose $0
        StrCpy ${_RESULT} "0"
        ${exitDo}
      ${endIf}
      StrCpy ${_RESULT} "1"
      IntOp $1 $1 + 1
      ${if} $1 >= ${_TRIES}
        ${exitDo}
      ${endIf}
      Sleep 500
    ${loop}
    ClearErrors
  ${endIf}
  Pop $1
  Pop $0
!macroend

!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    ${ifNot} ${isUpdated}       ; during an update the installer has checked already
      !insertmacro IS_POWERSHELL_AVAILABLE
      !insertmacro _CHECK_APP_RUNNING
    ${endIf}
  !else
    StrCpy $solbyStage ""
    ${if} ${isUpdated}
    ${andIf} ${Silent}
      !insertmacro solbyBusy 60 $R0
      ${if} $R0 == "1"
        !insertmacro quitSuccess
      ${endIf}
      !ifndef APP_PACKAGE_URL     ; the small web installer carries no package inside
        !include "installer-stage.nsh"
      !endif
    ${else}
      !insertmacro IS_POWERSHELL_AVAILABLE
      !insertmacro _CHECK_APP_RUNNING
    ${endIf}
  !endif
!macroend

; The old version could not be removed: its files are back in place, so a silent update just leaves (no dialog).
!macro customUnInstallCheck
  ${if} ${Errors}
    DetailPrint "Could not start the old uninstaller."
    ClearErrors
  ${elseIf} $R0 != 0
    ${if} ${Silent}
      ${if} $solbyStage != ""
        RMDir /r "$solbyStage"
      ${endIf}
    ${else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    ${endIf}
    SetErrorLevel 2
    Quit
  ${endIf}
!macroend

!macro customInstall
  ; the update that Windows was asked to finish at the next sign-in (src/main/updater.js) is done now
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "SolbyUpdate"
  !ifdef APP_PACKAGE_STORE_FILE
    RMDir /r "$LOCALAPPDATA\solby-updater"               ; ~100 MB copies that the updater cannot reuse
  !endif
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby" "" "Solby"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\DefaultIcon" "" "$INSTDIR\Solby.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\shell\open\command" "" '"$INSTDIR\Solby.exe"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities" "ApplicationName" "Solby"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities" "ApplicationDescription" "A calm browser that follows the sun"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities" "ApplicationIcon" "$INSTDIR\Solby.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\StartMenu" "StartMenuInternet" "Solby"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\URLAssociations" "http" "SolbyURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\URLAssociations" "https" "SolbyURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\FileAssociations" ".htm" "SolbyHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\FileAssociations" ".html" "SolbyHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Solby\Capabilities\FileAssociations" ".pdf" "SolbyHTML"
  WriteRegStr HKCU "Software\RegisteredApplications" "Solby" "Software\Clients\StartMenuInternet\Solby\Capabilities"
  WriteRegStr HKCU "Software\Classes\SolbyURL" "" "Solby link"
  WriteRegStr HKCU "Software\Classes\SolbyURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\SolbyURL\DefaultIcon" "" "$INSTDIR\Solby.exe,0"
  WriteRegStr HKCU "Software\Classes\SolbyURL\shell\open\command" "" '"$INSTDIR\Solby.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\SolbyHTML" "" "Solby document"
  WriteRegStr HKCU "Software\Classes\SolbyHTML\DefaultIcon" "" "$INSTDIR\Solby.exe,0"
  WriteRegStr HKCU "Software\Classes\SolbyHTML\shell\open\command" "" '"$INSTDIR\Solby.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; Runs for the old version during every update too: then the registration stays, otherwise Windows
; could notice a missing program and reset the default browser.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Solby"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Solby"
    DeleteRegKey HKCU "Software\Classes\SolbyURL"
    DeleteRegKey HKCU "Software\Classes\SolbyHTML"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "SolbyUpdate"
    RMDir /r "$LOCALAPPDATA\solby-updater"             ; downloaded updates
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
