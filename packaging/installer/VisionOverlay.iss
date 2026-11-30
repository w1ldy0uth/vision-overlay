#ifndef Payload
  #error Supply the verified installed payload directory.
#endif

[Setup]
AppId={#ApplicationId}
AppName={#ApplicationName}
AppVersion={#Version}
AppPublisher=Vision Overlay
#ifdef Development
DefaultDirName={localappdata}\Programs\Vision Overlay Development
PrivilegesRequired=lowest
#else
DefaultDirName={autopf}\Vision Overlay
PrivilegesRequired=admin
#endif
DefaultGroupName=Vision Overlay
UninstallDisplayIcon={app}\VisionOverlay.exe
OutputDir={#Destination}
OutputBaseFilename={#SetupName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
CloseApplications=no
RestartApplications=no
SetupLogging=yes
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
russian.UninstallShortcut=Удалить %1
english.UninstallShortcut=Uninstall %1
russian.CloseBeforeUninstall=Закройте Vision Overlay через меню в трее, выйдите из игры и дождитесь завершения захвата. Затем повторите удаление.
english.CloseBeforeUninstall=Close Vision Overlay from the notification area, exit the game and wait for capture to finish, then retry uninstall.

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Payload}\components\scripts\CaptureTasks.ps1"; Flags: dontcopy

[Icons]
Name: "{group}\{#ApplicationName}"; Filename: "{app}\VisionOverlay.exe"
Name: "{group}\{cm:UninstallShortcut,{#ApplicationName}}"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\VisionOverlay.exe"; Flags: nowait postinstall skipifsilent runasoriginaluser

[Code]
var
  WatchersStopped: Boolean;

function CaptureTasks(const Script, Mode: String; var ExitCode: Integer): Boolean;
begin
#ifdef Development
  ExitCode := 0;
  Result := True;
#else
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + Script +
    '" -Mode ' + Mode + ' -AppRoot "' + ExpandConstant('{app}') + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ExitCode);
#endif
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\VisionOverlay.exe')) and
     not FileExists(ExpandConstant('{app}\installed.json')) then
  begin
    Result := 'Choose a different folder. This folder contains a portable installation.';
    exit;
  end;
  ExtractTemporaryFile('CaptureTasks.ps1');
  if not CaptureTasks(ExpandConstant('{tmp}\CaptureTasks.ps1'), 'Prepare', ExitCode) or (ExitCode <> 0) then
    Result := 'Close Vision Overlay from the notification area, exit the game and wait for capture to finish.'
  else
    WatchersStopped := True;
end;

procedure ResumeWatchers;
var
  ExitCode: Integer;
begin
  if WatchersStopped then
  begin
    WatchersStopped := False;
    if not CaptureTasks(ExpandConstant('{tmp}\CaptureTasks.ps1'), 'Resume', ExitCode) or (ExitCode <> 0) then
      Log('Could not restart Vision Overlay capture tasks.');
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then ResumeWatchers;
end;

procedure DeinitializeSetup;
begin
  ResumeWatchers;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ExitCode: Integer;
begin
  if CurUninstallStep = usUninstall then
    if not CaptureTasks(ExpandConstant('{app}\components\scripts\CaptureTasks.ps1'), 'Remove', ExitCode) or (ExitCode <> 0) then
    begin
      SuppressibleMsgBox(CustomMessage('CloseBeforeUninstall'), mbError, MB_OK, IDOK);
      Abort;
    end;
end;
