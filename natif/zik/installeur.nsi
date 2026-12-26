; Installateur de Zik byMdS : pour le seul compte courant, sans droits d'administrateur.
; makensis /INPUTCHARSET UTF8 /DSOURCE=<dossier avec Zik.exe et LISEZMOI.txt> /DSORTIE=<fichier .exe> installeur.nsi
Unicode True
!include "MUI2.nsh"

!define NOM "Zik byMdS"
!define VERSION "0.7.1"
!define DESINSTALLER "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NOM}"

Name "${NOM}"
OutFile "${SORTIE}"
RequestExecutionLevel user
; à côté, pas dedans : %LOCALAPPDATA%\Zik byMdS contient les morceaux et les sons, qu'on ne touche jamais
InstallDir "$LOCALAPPDATA\Programs\${NOM}"
InstallDirRegKey HKCU "${DESINSTALLER}" "InstallLocation"
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Zik.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Lancer ${NOM}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

; un programme ouvert ne peut pas être remplacé : on le dit au lieu d'échouer en route
!macro ATTENDRE_FERMETURE
  attendre:
  IfFileExists "$INSTDIR\Zik.exe" 0 libre
  ClearErrors
  FileOpen $0 "$INSTDIR\Zik.exe" a
  IfErrors 0 ferme
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NOM} est ouvert. Fermez-le, puis choisissez « Réessayer »." /SD IDCANCEL IDRETRY attendre
  Abort
  ferme:
  FileClose $0
  libre:
!macroend

Section
  !insertmacro ATTENDRE_FERMETURE
  SetOutPath "$INSTDIR"
  File "${SOURCE}\Zik.exe"
  File "${SOURCE}\LISEZMOI.txt"
  WriteUninstaller "$INSTDIR\Desinstaller.exe"
  CreateShortcut "$SMPROGRAMS\${NOM}.lnk" "$INSTDIR\Zik.exe"
  CreateShortcut "$DESKTOP\${NOM}.lnk" "$INSTDIR\Zik.exe"
  WriteRegStr HKCU "${DESINSTALLER}" "DisplayName" "${NOM}"
  WriteRegStr HKCU "${DESINSTALLER}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${DESINSTALLER}" "DisplayIcon" "$INSTDIR\Zik.exe"
  WriteRegStr HKCU "${DESINSTALLER}" "Publisher" "Zik byMdS"
  WriteRegStr HKCU "${DESINSTALLER}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${DESINSTALLER}" "UninstallString" '"$INSTDIR\Desinstaller.exe"'
  WriteRegStr HKCU "${DESINSTALLER}" "QuietUninstallString" '"$INSTDIR\Desinstaller.exe" /S'
  WriteRegDWORD HKCU "${DESINSTALLER}" "NoModify" 1
  WriteRegDWORD HKCU "${DESINSTALLER}" "NoRepair" 1
  SectionGetSize 0 $0
  WriteRegDWORD HKCU "${DESINSTALLER}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  !insertmacro ATTENDRE_FERMETURE
  Delete "$INSTDIR\Zik.exe"
  Delete "$INSTDIR\LISEZMOI.txt"
  Delete "$INSTDIR\Desinstaller.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${NOM}.lnk"
  Delete "$DESKTOP\${NOM}.lnk"
  DeleteRegKey HKCU "${DESINSTALLER}"
  ; les morceaux et les sons restent dans %LOCALAPPDATA%\Zik byMdS
SectionEnd
