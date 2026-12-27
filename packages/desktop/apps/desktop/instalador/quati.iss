; Instalador de Windows, compilado pelo Inno Setup 6 em empacotar-windows.ps1. Instala só para quem está usando o
; computador, sem pedir administrador. Desinstalar deixa as conversas e as configurações.
[Setup]
AppId=io.github.claudiumio.quati
AppName=Quati Code
AppVersion={#Versao}
AppVerName=Quati Code {#Versao}
AppPublisher=Quati
AppPublisherURL=https://github.com/claudiumio/quati
AppSupportURL=https://github.com/claudiumio/quati/issues
VersionInfoVersion={#VersaoNumero}
PrivilegesRequired=lowest
DefaultDirName={autopf}\Quati Code
DisableProgramGroupPage=yes
DisableDirPage=auto
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
SetupIconFile=..\assets\icon-prod\icon.ico
UninstallDisplayIcon={app}\Quati Code.exe
WizardStyle=modern
WizardSmallImageFile=canto.bmp
Compression=lzma2/max
SolidCompression=yes
CloseApplications=force
OutputDir={#Saida}
OutputBaseFilename={#Nome}
#ifdef Assinar
SignTool=quati
SignedUninstaller=yes
#endif

[Languages]
Name: "br"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "mesa"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#Pasta}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Quati Code"; Filename: "{app}\Quati Code.exe"; AppUserModelID: "io.github.claudiumio.quati"
Name: "{autodesktop}\Quati Code"; Filename: "{app}\Quati Code.exe"; AppUserModelID: "io.github.claudiumio.quati"; Tasks: mesa

[Registry]
Root: HKA; Subkey: "Software\Classes\quati"; ValueType: string; ValueData: "URL:Quati Code"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\quati"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKA; Subkey: "Software\Classes\quati\DefaultIcon"; ValueType: string; ValueData: """{app}\Quati Code.exe"",0"
Root: HKA; Subkey: "Software\Classes\quati\shell\open\command"; ValueType: string; ValueData: """{app}\Quati Code.exe"" ""%1"""

[Run]
Filename: "{app}\Quati Code.exe"; Description: "{cm:LaunchProgram,Quati Code}"; Flags: nowait postinstall skipifsilent

; Fecha o app e o servidor, que roda de uma cópia em %APPDATA%\quati.stable\cli.
[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM ""Quati Code.exe"""; Flags: runhidden; RunOnceId: "app"
Filename: "{app}\quati-cli.exe"; Parameters: "service stop"; Flags: runhidden; RunOnceId: "servidor"

[UninstallDelete]
Type: filesandordirs; Name: "{userappdata}\quati.stable\cli"
