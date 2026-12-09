; Hooks for the installer Tauri makes (tauri.conf.json bundle.windows.nsis.installerHooks).
;
; One page of our own, after the files are in and before the finish page: what
; the app sends where, with the privacy policy a click away, and two choices.
; Whether TinyFloor opens when you sign in to Windows, and whether it sends
; usage data. The app reads them from files in its config folder (src/lib.rs):
;   start-at-login-set  start at login is decided; the app doesn't turn it on itself
;   no-analytics        no usage data
; An update installs without pages (quietly), so what was chosen stays.

; An update moves the app's file aside before the new one goes in: a running
; program can be renamed, not replaced, so the app stays on screen while this
; installs and then starts the new copy itself (src/updates.rs), which removes
; the old file. If the move fails, the running app is asked to close the way
; Windows would ask, but at once (Windows' own search takes up to a minute):
; its hidden window (src/session.rs) is titled with its path. Then this starts
; the new copy.
Var ClosedApp
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
    Delete "$INSTDIR\${MAINBINARYNAME}.old"
    ClearErrors
    Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.old"
    ${If} ${Errors}
      FindWindow $0 "TinyFloorSession" "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $0 <> 0
        ; WM_ENDSESSION: the session is ending
        SendMessage $0 0x0016 1 0 /TIMEOUT=3000
        StrCpy $1 0
        ; Up to 5 s for it to go.
        ${Do}
          Sleep 100
          IntOp $1 $1 + 1
          FindWindow $0 "TinyFloorSession" "$INSTDIR\${MAINBINARYNAME}.exe"
          ${If} $0 = 0
          ${OrIf} $1 >= 50
            ${ExitDo}
          ${EndIf}
        ${Loop}
        Sleep 300
        StrCpy $ClosedApp 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $ClosedApp = 1
    Exec '"$INSTDIR\${MAINBINARYNAME}.exe"'
  ${EndIf}
!macroend

; The moved-aside copy, if an update's new copy never removed it.
!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\${MAINBINARYNAME}.old"
!macroend

!define PRIVACYURL "https://www.tinyfloor.com/privacy"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"

!macro NSIS_HOOK_PREFINISHPAGE
  Var ChoicesStartAtLogin
  Var ChoicesAnalytics

  Function ChoicesPage
    ${If} $PassiveMode = 1
    ${OrIf} ${Silent}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Before you start" "How TinyFloor runs on this computer."
    nsDialogs::Create 1018
    Pop $0
    ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

    ${NSD_CreateLabel} 0 0 100% 24u "TinyFloor connects to your office over the internet. It also sends usage data, so we can see what to improve. The privacy policy says what is collected and why."
    Pop $0
    ${NSD_CreateLink} 0 28u 100% 10u "Read the privacy policy"
    Pop $0
    ${NSD_OnClick} $0 ChoicesOpenPrivacy

    ; Ticked unless an earlier install was told otherwise.
    ${NSD_CreateCheckbox} 0 54u 100% 10u "Open TinyFloor when I sign in to Windows"
    Pop $ChoicesStartAtLogin
    ReadRegStr $1 HKCU "${RUNKEY}" "${PRODUCTNAME}"
    ${If} $1 != ""
    ${OrIfNot} ${FileExists} "$APPDATA\${BUNDLEID}\start-at-login-set"
      ${NSD_Check} $ChoicesStartAtLogin
    ${EndIf}

    ${NSD_CreateCheckbox} 0 70u 100% 10u "Send usage data to help improve TinyFloor"
    Pop $ChoicesAnalytics
    ${IfNot} ${FileExists} "$APPDATA\${BUNDLEID}\no-analytics"
      ${NSD_Check} $ChoicesAnalytics
    ${EndIf}

    ${NSD_CreateLabel} 0 92u 100% 20u "You can change when it opens later from the tray."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function ChoicesOpenPrivacy
    Pop $0
    ExecShell "open" "${PRIVACYURL}"
  FunctionEnd

  Function ChoicesPageLeave
    CreateDirectory "$APPDATA\${BUNDLEID}"
    ${NSD_GetState} $ChoicesStartAtLogin $1
    ${If} $1 = ${BST_CHECKED}
      ; The app turns it on when it first opens.
      Delete "$APPDATA\${BUNDLEID}\start-at-login-set"
    ${Else}
      FileOpen $2 "$APPDATA\${BUNDLEID}\start-at-login-set" w
      FileClose $2
      DeleteRegValue HKCU "${RUNKEY}" "${PRODUCTNAME}"
    ${EndIf}
    ${NSD_GetState} $ChoicesAnalytics $1
    ${If} $1 = ${BST_CHECKED}
      Delete "$APPDATA\${BUNDLEID}\no-analytics"
    ${Else}
      FileOpen $2 "$APPDATA\${BUNDLEID}\no-analytics" w
      FileClose $2
    ${EndIf}
  FunctionEnd

  Page custom ChoicesPage ChoicesPageLeave
!macroend
