#requires -Version 5.1
param(
    [Parameter(Mandatory)][ValidateSet('Prepare','Resume','Remove')][string]$Mode,
    [Parameter(Mandatory)][string]$AppRoot
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($AppRoot)
$watcher = Join-Path $root 'components/scripts/Watch-GameCapture.ps1'
$powershell = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$arguments = '-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "' + $watcher + '"'
$tasks = @(Get-ScheduledTask -TaskPath '\' | Where-Object {
    $_.TaskName -match '^VisionOverlay-AutoCapture-[0-9A-F]{16}$' -and
    @($_.Actions).Count -eq 1 -and $_.Actions[0].Execute -eq $powershell -and
    $_.Actions[0].Arguments -eq $arguments -and $_.Actions[0].WorkingDirectory -eq $root
})
if ($Mode -eq 'Resume') {
    if (Test-Path -LiteralPath $watcher -PathType Leaf) {
        foreach ($task in $tasks) {
            if ($task.State -eq 'Ready') { $task | Start-ScheduledTask }
        }
    }
    return
}
$images = @((Join-Path $root 'VisionOverlay.exe'), (Join-Path $root 'components/vision-server.exe'), (Join-Path $root 'components/capture-probe.exe'))
if ((Get-CimInstance Win32_Process -Filter "Name='VisionOverlay.exe' OR Name='vision-server.exe' OR Name='capture-probe.exe'" |
    Where-Object { $_.ExecutablePath -in $images }) -or
    ($tasks.Count -and (Get-Process GenshinImpact -ErrorAction SilentlyContinue))) { exit 10 }
foreach ($task in $tasks) {
    if ($task.State -eq 'Running' -or $task.State -eq 'Queued') { $task | Stop-ScheduledTask }
    if ($Mode -eq 'Remove') { $task | Unregister-ScheduledTask -Confirm:$false }
}
