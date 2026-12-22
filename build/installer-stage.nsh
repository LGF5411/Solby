; Included from customCheckAppRunning, inside the install section; runs during a silent update only.
; Unpacks the new version to "<folder>.next" on the same disk while the old one still works, then
; replaces the stock unpacking step (extractUsing7za) with a quick rename. Any trouble = stock behaviour.

  RMDir /r "$INSTDIR.next"
  ClearErrors
  CreateDirectory "$INSTDIR.next"
  ${ifNot} ${Errors}
    SetCompress off
    File /oname=$PLUGINSDIR\app-64.7z "${APP_64}"
    SetCompress "${COMPRESS}"
    SetOutPath "$INSTDIR.next"
    Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
    SetOutPath $INSTDIR
    ${if} ${FileExists} "$INSTDIR.next\${APP_EXECUTABLE_FILENAME}"
    ${andIf} ${FileExists} "$INSTDIR.next\resources\app.asar"
      StrCpy $solbyStage "$INSTDIR.next"
    ${else}
      RMDir /r "$INSTDIR.next"
    ${endIf}
  ${endIf}
  ClearErrors

  ; opened again while unpacking? leave it alone, the update waits for the next close
  !insertmacro solbyBusy 4 $R0
  ${if} $R0 == "1"
    RMDir /r "$INSTDIR.next"
    !insertmacro quitSuccess
  ${endIf}

  ; from here on the stock File line for app-64.7z finds it in place and does not write it a second time
  SetOverwrite off

  !macroundef extractUsing7za
  !macro extractUsing7za FILE
    SetOverwrite on
    StrCpy $R4 "1"                      ; 1 = still to be unpacked the usual way
    ${if} $solbyStage != ""
      StrCpy $R4 "0"
      FindFirst $R1 $R2 "$solbyStage\*.*"
      ${doWhile} $R2 != ""
        ${if} $R2 != "."
        ${andIf} $R2 != ".."
          ClearErrors
          Rename "$solbyStage\$R2" "$OUTDIR\$R2"
          ${if} ${Errors}
            StrCpy $R4 "1"
          ${endIf}
        ${endIf}
        FindNext $R1 $R2
      ${loop}
      FindClose $R1
      RMDir /r "$solbyStage"
      ClearErrors
    ${endIf}
    ${if} $R4 == "1"
      Nsis7z::Extract "${FILE}"
      ClearErrors
    ${endIf}
  !macroend
