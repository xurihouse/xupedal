; SPDX-FileCopyrightText: 2026 Ramon Rocha Moreira
; SPDX-License-Identifier: GPL-3.0-or-later
;
; The Windows installer, Xupedal-Setup-<VERSION>.exe (Inno Setup 6, https://jrsoftware.org/isinfo.php).
; It installs the folder tools/desktop/package.py makes (dist\Xupedal); package.py runs it:
;   ISCC /DAppVersion=<VERSION> tools\desktop\xupedal.iss
; For the current user only (no administrator prompt): %LOCALAPPDATA%\Programs\Xupedal.
; The user's data (%APPDATA%\Xupedal: board, presets, riffs, IRs, captures) is never touched,
; not even by the uninstaller.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6F3B2C1E-8A4D-4E7B-9C25-58D0A1B7E3F4}
AppName=Xupedal
AppVersion={#AppVersion}
AppVerName=Xupedal {#AppVersion}
AppPublisher=Ramon Rocha Moreira
AppPublisherURL=https://xupedal.com
AppSupportURL=https://github.com/xurihouse/xupedal
DefaultDirName={autopf}\Xupedal
DefaultGroupName=Xupedal
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\..\dist
OutputBaseFilename=Xupedal-Setup-{#AppVersion}
SetupIconFile=..\..\cpp\src\platform\desktop\xupedal.ico
UninstallDisplayIcon={app}\Xupedal.exe
UninstallDisplayName=Xupedal
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; an open Xupedal (app.cpp's single-copy mutex) is asked to close before files are replaced
AppMutex=Local\XupedalApp
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\..\dist\Xupedal\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; an update replaces the whole program folder (old Python packages don't linger)
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\web"

[Icons]
Name: "{autoprograms}\Xupedal"; Filename: "{app}\Xupedal.exe"
Name: "{autodesktop}\Xupedal"; Filename: "{app}\Xupedal.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Xupedal.exe"; Description: "{cm:LaunchProgram,Xupedal}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; files Python writes next to its modules while running
Type: filesandordirs; Name: "{app}\__pycache__"
Type: filesandordirs; Name: "{app}\python"
