Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"

!define TITLE "Умный склад"
!define CLIENT "Умный склад — клиент"
!define EXE "WarehouseClient.exe"
!define VERSION "1.0.1"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenFactoryWarehouseClient"
!define WEBVIEW "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "${CLIENT}"
OutFile "${WORK}/OpenFactory-Client-Setup-${VERSION}-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\OpenFactoryWarehouseClient"
SetCompressor /SOLID lzma
ShowInstDetails nevershow
VIProductVersion "1.0.1.0"
VIAddVersionKey "ProductName" "${CLIENT}"
VIAddVersionKey "FileDescription" "Установка клиента «Умный склад»"
VIAddVersionKey "CompanyName" "Open Factory"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Open Factory 2026"
!define MUI_ICON "../assets/icon.ico"
!define MUI_UNICON "../assets/icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить Умный склад"
!define MUI_FINISHPAGE_TITLE "Клиент установлен"
!define MUI_FINISHPAGE_TEXT "На рабочем столе создан ярлык «Умный склад — клиент». При первом запуске проверьте адрес сервера склада и нажмите «Подключиться»."
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Function CheckRuntime
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW}" "pv"
  ${EndIf}
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Для клиента требуется 64-разрядная Windows." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $1 < 394802
    MessageBox MB_OK|MB_ICONSTOP "Установите .NET Framework 4.6.2 или новее и повторите установку." /SD IDOK
    Abort
  ${EndIf}
  Call CheckRuntime
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    MessageBox MB_YESNO|MB_ICONQUESTION "Для окна склада требуется Microsoft Edge WebView2 Runtime. Загрузить и установить его с сайта Microsoft? Для этого потребуется интернет." /SD IDNO IDYES installRuntime
    Abort
    installRuntime:
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "${WORK}/MicrosoftEdgeWebview2Setup.exe"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
    Call CheckRuntime
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_OK|MB_ICONSTOP "Не удалось установить WebView2. В закрытой сети используйте автономный установщик Microsoft Edge WebView2 Runtime x64, затем повторите установку клиента." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Client"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${WORK}/out/WarehouseClient.exe"
  File "${WORK}/out/Microsoft.Web.WebView2.Core.dll"
  File "${WORK}/out/Microsoft.Web.WebView2.WinForms.dll"
  File "${WORK}/out/WebView2Loader.dll"
  File "${WORK}/out/LICENSE.txt"
  File "${WORK}/out/NOTICE.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\${CLIENT}.lnk" "$INSTDIR\${EXE}"
  CreateShortcut "$SMPROGRAMS\${CLIENT}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${REG}" "DisplayName" "${CLIENT}"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REG}" "Publisher" "Open Factory"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\${CLIENT}.lnk"
  Delete "$SMPROGRAMS\${CLIENT}.lnk"
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\NOTICE.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${REG}"
SectionEnd
