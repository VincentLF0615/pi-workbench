; Use a separately versioned icon path so Explorer does not reuse an old
; low-resolution icon cached under the executable's unchanged path.
!macro NSIS_HOOK_POSTINSTALL
  IfFileExists "$DESKTOP\${PRODUCTNAME}.lnk" 0 +2
    CreateShortCut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\pi-workbench-iso-v4.ico" 0
  IfFileExists "$SMPROGRAMS\${PRODUCTNAME}.lnk" 0 +2
    CreateShortCut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\pi-workbench-iso-v4.ico" 0
  IfFileExists "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" 0 +2
    CreateShortCut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\pi-workbench-iso-v4.ico" 0

  ; A fresh Workbench install should be usable immediately. Silent installs
  ; (deployment/CI) skip this prompt so they can never block on a dialog.
  IfSilent PiWorkbenchSkipPiBootstrap
  IfFileExists "$PROFILE\.pi\agent\bin\pi-launcher.js" PiWorkbenchSkipPiBootstrap
  IfFileExists "$APPDATA\npm\pi.cmd" PiWorkbenchSkipPiBootstrap
  IfFileExists "$LOCALAPPDATA\pi-workbench\pi\current\dist\bundle\cli.js" PiWorkbenchSkipPiBootstrap
  SearchPath $0 "pi.exe"
  StrCmp $0 "" 0 PiWorkbenchSkipPiBootstrap
  SearchPath $0 "pi.cmd"
  StrCmp $0 "" 0 PiWorkbenchSkipPiBootstrap
  SearchPath $0 "pi.bat"
  StrCmp $0 "" 0 PiWorkbenchSkipPiBootstrap
  MessageBox MB_YESNO|MB_ICONQUESTION "没有检测到 Pi。$\r$\n$\r$\n是否现在从 https://pi.dev 官方安装 Pi？$\r$\n安装会在单独的终端窗口中进行，不会影响 Workbench 本身的安装。" IDNO PiWorkbenchSkipPiBootstrap
  ExecShell "open" "powershell.exe" "-NoProfile -ExecutionPolicy Bypass -Command $\"irm https://pi.dev/install.ps1 | iex$\"" SW_SHOWNORMAL
  PiWorkbenchSkipPiBootstrap:
!macroend
