; Inno Setup script for the School App Windows app.
; Built by .github/workflows/build-windows.yml after `flutter build windows`.
; Run by hand:  ISCC /DAppVersion=0.1.0 packaging\windows\school.iss

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#define AppName "School App"
#define AppExe "rcsn_mobile_app.exe"
#define BuildDir "..\..\build\windows\x64\runner\Release"

[Setup]
AppId={{FB1FEA8F-372A-42D0-A514-2C4456F0E02D}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Rakai Community School of Nursing
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir=..\..\dist
OutputBaseFilename=SchoolApp-Setup-{#AppVersion}
SetupIconFile=app_icon.ico
UninstallDisplayIcon={app}\{#AppExe}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Installs for the current user without an admin prompt; the person running
; setup can choose "all users" in the dialog.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#BuildDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Launch {#AppName}"; Flags: nowait postinstall skipifsilent
