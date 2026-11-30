#requires -Version 5.1
[CmdletBinding()]
param([switch]$Library)

function Read-ReleaseVersion([string]$Tag) {
    if ($Tag -cnotmatch '^v?(?<core>(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7}))(?:-beta\.(?<beta>0|[1-9]\d{0,7}))?$') { return }
    [pscustomobject]@{
        Core = [version]$Matches.core
        Beta = if ($Matches.ContainsKey('beta')) { [int]$Matches.beta } else { [int]::MaxValue }
    }
}

function Find-SetupRelease($Releases, [string]$InstalledVersion) {
    $current = Read-ReleaseVersion $InstalledVersion
    if (!$current) { throw 'Unsupported installed version.' }
    $best = $null
    foreach ($release in $Releases) {
        if ($release.draft -or ($release.prerelease -and $current.Beta -eq [int]::MaxValue)) { continue }
        if ($release.tag_name -cnotlike 'v*') { continue }
        $version = Read-ReleaseVersion $release.tag_name
        if (!$version -or ([bool]$release.prerelease -ne ($version.Beta -ne [int]::MaxValue))) { continue }
        if ($version.Core -lt $current.Core -or ($version.Core -eq $current.Core -and $version.Beta -le $current.Beta)) { continue }
        if ($best -and ($version.Core -lt $best.Version.Core -or ($version.Core -eq $best.Version.Core -and $version.Beta -le $best.Version.Beta))) { continue }
        $name = 'VisionOverlay-' + $release.tag_name.Substring(1) + '-windows-x64-setup.exe'
        $url = 'https://github.com/w1ldy0uth/vision-overlay/releases/download/' + $release.tag_name + '/' + $name
        $assets = @($release.assets | Where-Object {
            $_.name -ceq $name -and $_.state -eq 'uploaded' -and $_.browser_download_url -ceq $url -and
            $_.digest -cmatch '^sha256:[0-9a-f]{64}$' -and $_.size -gt 0 -and $_.size -le 200MB
        })
        if ($assets.Count -eq 1) {
            $best = [pscustomobject]@{ Release=$release; Version=$version; Asset=$assets[0]; Url=$url }
        }
    }
    return $best
}

function Save-SetupFile($Update, [string]$Path) {
    Add-Type -AssemblyName System.Net.Http
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $deadline = [Threading.CancellationTokenSource]::new([TimeSpan]::FromMinutes(4))
    try {
        $client.DefaultRequestHeaders.UserAgent.ParseAdd('VisionOverlay-Updater/1.0')
        $uri = [uri]$Update.Url
        for ($hop = 0; $hop -lt 6; $hop++) {
            if ($uri.Scheme -ne 'https' -or $uri.Host -notin 'github.com','release-assets.githubusercontent.com','objects.githubusercontent.com' -or
                $uri.UserInfo -or !$uri.IsDefaultPort) { throw 'Untrusted setup download location.' }
            $result = $client.GetAsync($uri, [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $deadline.Token).GetAwaiter().GetResult()
            try {
                if ([int]$result.StatusCode -in 301,302,303,307,308 -and $result.Headers.Location) {
                    $uri = [uri]::new($uri, $result.Headers.Location)
                    continue
                }
                $null = $result.EnsureSuccessStatusCode()
                $source = $result.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
                $target = [IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
                try {
                    $bytes = 0L
                    $buffer = [byte[]]::new(65536)
                    while (($read = $source.ReadAsync($buffer,0,$buffer.Length,$deadline.Token).GetAwaiter().GetResult()) -gt 0) {
                        $bytes += $read
                        if ($bytes -gt $Update.Asset.size) { throw 'Setup exceeds the advertised size.' }
                        $target.Write($buffer,0,$read)
                    }
                    if ($bytes -ne $Update.Asset.size) { throw 'Setup download is incomplete.' }
                } finally { $target.Dispose(); $source.Dispose() }
                return
            } finally { $result.Dispose() }
        }
        throw 'Too many setup download redirects.'
    } finally { $deadline.Dispose(); $client.Dispose() }
}

function Open-VerifiedSetup([string]$Path, [string]$Digest) {
    $file = [IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        $actual = (Get-FileHash -InputStream $file -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($Digest -cne "sha256:$actual") { throw 'Контрольная сумма установщика не совпадает. Обновление остановлено.' }
        return $file
    } catch { $file.Dispose(); throw }
}

function Stop-ClosedWebViewProfile([string]$DataRoot) {
    $profile = [regex]::Escape((Join-Path $DataRoot 'webview2\EBWebView'))
    $pattern = '(?i)(?:^|\s)--user-data-dir=(?:"' + $profile + '"|' + $profile + '(?:\s|$))'
    $views = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
        Where-Object { $_.CommandLine -match $pattern })
    if (!$views.Count) { return }
    # Closing the controller is asynchronous. Let its browser flush first.
    Wait-Process -Id $views.ProcessId -Timeout 5 -ErrorAction SilentlyContinue
    foreach ($view in $views) {
        $live = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $view.ProcessId)
        if ($live -and $live.CreationDate -eq $view.CreationDate -and
            $live.Name -eq 'msedgewebview2.exe' -and $live.CommandLine -match $pattern) {
            Stop-Process -Id $live.ProcessId
        }
    }
}

if ($Library) { return }

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Runtime.Paths.ps1')
if (!$installed) { throw 'Updates require an installed copy.' }
Add-Type -AssemblyName System.Windows.Forms
$title = 'Vision Overlay'
$created = $false
$mutex = [Threading.Mutex]::new($false,'Local\VisionOverlayInstalledUpdater',[ref]$created)
if (!$created) { $mutex.Dispose(); return }
$verified = $null
$stopped = $false
$launcher = Join-Path $projectRoot 'VisionOverlay.exe'
$server = Join-Path $binaryRoot 'vision-server.exe'
try {
    $manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'installed.json') -Raw | ConvertFrom-Json
    $releases = Invoke-RestMethod -UseBasicParsing -TimeoutSec 20 -Uri 'https://api.github.com/repos/w1ldy0uth/vision-overlay/releases?per_page=30' -Headers @{
        'User-Agent'='VisionOverlay-Updater/1.0'
        'Accept'='application/vnd.github+json'
        'X-GitHub-Api-Version'='2022-11-28'
    }
    $update = Find-SetupRelease $releases $manifest.version
    if (!$update) {
        [void][Windows.Forms.MessageBox]::Show('Подходящих обновлений пока нет.', $title)
        return
    }
    $date = ([DateTimeOffset]$update.Release.published_at).ToLocalTime().ToString('d')
    $confirm = [Windows.Forms.MessageBox]::Show(
        "Версия $($update.Release.tag_name) опубликована $date. Перед установкой закройте игру и дождитесь окончания захвата. Скачать и установить обновление?", $title, 'YesNo', 'Question')
    if ($confirm -ne 'Yes') { return }
    $dir = Join-Path $dataRoot ('updates/' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $setup = Join-Path $dir $update.Asset.name
    Save-SetupFile $update $setup
    $verified = Open-VerifiedSetup $setup $update.Asset.digest
    if (Get-Process -Name 'GenshinImpact','capture-probe' -ErrorAction SilentlyContinue) { throw 'Закройте игру и дождитесь окончания захвата перед установкой.' }
    $running = @(Get-CimInstance Win32_Process -Filter "Name='VisionOverlay.exe' OR Name='vision-server.exe'" |
        Where-Object { $_.ExecutablePath -in $launcher,$server } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
    $stop = Start-Process -FilePath $launcher -ArgumentList '--stop' -WindowStyle Hidden -PassThru -Wait
    if ($stop.ExitCode) { throw 'Не удалось подать команду остановки приложения.' }
    $stopped = $true
    if ($running.Count) { $running | Wait-Process -Timeout 25 }
    if (Get-CimInstance Win32_Process -Filter "Name='VisionOverlay.exe' OR Name='vision-server.exe'" | Where-Object { $_.ExecutablePath -in $launcher,$server }) {
        throw 'Сервер ещё работает. Обновление отложено.'
    }
    Stop-ClosedWebViewProfile $dataRoot
    $backup = Join-Path $dir 'database-before-update'
    New-Item -ItemType Directory -Path $backup | Out-Null
    foreach ($name in 'vision-overlay.sqlite3','vision-overlay.sqlite3-wal') {
        $source = Join-Path $dataRoot $name
        if (Test-Path -LiteralPath $source -PathType Leaf) { Copy-Item -LiteralPath $source -Destination $backup }
    }
    $installer = Start-Process -FilePath $setup -Verb RunAs -WindowStyle Hidden -ArgumentList ('/SP- /SILENT /NORESTART /RESTARTEXITCODE=3010 /DIR="' + $projectRoot + '"') -PassThru -Wait
    if ($installer.ExitCode -eq 3010) { $stopped = $false; [void][Windows.Forms.MessageBox]::Show('Для завершения обновления перезапустите Windows.', $title) }
    elseif ($installer.ExitCode -ne 0) { throw "Установка завершилась с кодом $($installer.ExitCode). Журнал Setup находится в папке TEMP." }
} catch {
    [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, $title, 'OK', 'Error')
} finally {
    if ($verified) { $verified.Dispose() }
    if ($stopped -and (Test-Path -LiteralPath $launcher -PathType Leaf)) { Start-Process -FilePath $launcher -WorkingDirectory $projectRoot -WindowStyle Hidden }
    $mutex.Dispose()
}
