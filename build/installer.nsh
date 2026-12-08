; Solby installer additions (electron-builder NSIS, per-user install).
; Registers Solby as a browser, so Windows lists it in Settings > Apps > Default apps.
; It does not take over links or files: the person chooses Solby there (Solby's menu opens that page).

!macro customInstall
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

!macro customUnInstall
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Solby"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Solby"
  DeleteRegKey HKCU "Software\Classes\SolbyURL"
  DeleteRegKey HKCU "Software\Classes\SolbyHTML"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
