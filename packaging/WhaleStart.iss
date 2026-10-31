; 鲸鲸启动！ installer (Inno Setup 6). Installs the client into the user's profile, no admin rights needed.
; Data (settings, logs, the bot's WeChat) lives beside the app in ..\data, so uninstalling never touches it.
#define MyAppName "鲸鲸启动！"
#define MyAppVersion "0.5.0"
#define MyAppExeName "WeChatAgent.exe"
#define SrcDir "C:\Users\tliu7\WeChatAgent\app"

[Setup]
AppId={{B7D1C0F2-6A2E-4C3B-9D1E-7A1F2B3C4D5E}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=TianbinLiu
AppPublisherURL=https://github.com/TianbinLiu/WhaleStart
AppSupportURL=https://github.com/TianbinLiu/WhaleStart/issues
DefaultDirName={localappdata}\WhaleStart\app
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableDirPage=no
PrivilegesRequired=lowest
OutputDir=C:\Users\tliu7\WeChatAgent\dist
OutputBaseFilename=WhaleStart-Setup-{#MyAppVersion}
SetupIconFile={#SrcDir}\resources\app\icon.ico
UninstallDisplayIcon={app}\resources\app\icon.ico
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
LZMANumBlockThreads=4
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "chinesesimplified"; MessagesFile: "C:\Users\tliu7\WeChatAgent\dist\ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务："

[Files]
Source: "{#SrcDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "storage.ini,Uninstall WeChatAgent.exe,*.bak-*,icon-launch*.ico,logo-master.png,cover-master.jpg"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\resources\app\icon.ico"; WorkingDir: "{app}"
Name: "{group}\卸载 {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\resources\app\icon.ico"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "立即打开 {#MyAppName}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
