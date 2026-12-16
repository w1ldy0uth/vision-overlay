#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Payload,
    [Parameter(Mandatory)][string]$Compiler,
    [switch]$Development
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$source = (Resolve-Path -LiteralPath $Payload).Path
$iscc = (Resolve-Path -LiteralPath $Compiler).Path
$rollup = Get-Content -LiteralPath (Join-Path $source 'package-manifest.json') -Raw | ConvertFrom-Json
$marker = Get-Content -LiteralPath (Join-Path $source 'portable.json') -Raw | ConvertFrom-Json
$version = $marker.version
$expected = [regex]::Match((Get-Content -LiteralPath (Join-Path $repo 'Cargo.toml') -Raw),'(?ms)^\[workspace.package\]\s*version\s*=\s*"([^"]+)"').Groups[1].Value
if ($version -cnotmatch '^\d+\.\d+\.\d+(?:-beta\.\d+)?$' -or $version -cne $expected -or
    $rollup.schema_version -ne 1 -or $rollup.platform -ne 'windows-x64' -or
    $rollup.version -cne $version -or $rollup.build_commit -cne $marker.build_commit) { throw 'Invalid installer payload metadata.' }
$head = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or (!$Development -and $head -cne $marker.build_commit) -or
    ($Development -and $marker.build_commit -cne 'development')) { throw 'Payload commit does not match the installer source.' }
$dist = Join-Path $repo 'dist'
$name = "VisionOverlay-$version-windows-x64-setup$(if($Development){'-dev'})"
$setup = Join-Path $dist "$name.exe"
if (Test-Path -LiteralPath $setup) { throw 'Setup already exists. Choose a fresh output.' }
$stage = Join-Path $repo ('local-data/installer-payload-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$installFiles = @(
    foreach ($entry in $rollup.files) {
        $path = [string]$entry.path
        if ($path -match '(^/|\\|:|//|(^|/)\.\.?(/|$)|^data(/|$))' -or !$path -or !$seen.Add($path)) {
            throw "Unsafe or duplicate payload path: $path"
        }
        $from = Join-Path $source $path
        $file = Get-Item -LiteralPath $from
        if ($file.PSIsContainer -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint -or
            $file.Length -ne $entry.bytes -or (Get-FileHash -LiteralPath $from).Hash.ToLowerInvariant() -cne $entry.sha256) {
            throw "Payload file has changed: $path"
        }
        $to = if ($path -eq 'portable.json') { 'installed.json' } else { $path }
        $target = Join-Path $stage $to
        New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
        if ($path -in 'README.txt','README.md','README.ru.md') {
            $readme = if ($path -eq 'README.ru.md') { 'README.ru.md' } else { 'README.md' }
            Copy-Item -LiteralPath (Join-Path $repo "packaging/installer/$readme") -Destination $target
        } else { Copy-Item -LiteralPath $from -Destination $target }
        @{path=$to;bytes=(Get-Item -LiteralPath $target).Length;sha256=(Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant()}
    }
)
$taskScript = Join-Path $stage 'components/scripts/CaptureTasks.ps1'
Copy-Item -LiteralPath (Join-Path $repo 'packaging/installer/CaptureTasks.ps1') -Destination $taskScript
$rollup.files = $installFiles + @(@{
    path='components/scripts/CaptureTasks.ps1';bytes=(Get-Item -LiteralPath $taskScript).Length
    sha256=(Get-FileHash -LiteralPath $taskScript).Hash.ToLowerInvariant()
})
$rollup | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $stage 'package-manifest.json') -Encoding UTF8
foreach ($required in 'VisionOverlay.exe','installed.json','components/scripts/Update-Installed.ps1') {
    if (!(Test-Path -LiteralPath (Join-Path $stage $required) -PathType Leaf)) { throw "Missing installer component: $required" }
}
$appId = if ($Development) { 'VisionOverlay-development' } else { 'VisionOverlay-8260c930-1a34-4cc9-8ee9-d88f4db7c171' }
$appName = if ($Development) { 'Vision Overlay (development)' } else { 'Vision Overlay' }
$defines = @("/DPayload=$stage", "/DVersion=$version", "/DApplicationId=$appId", "/DApplicationName=$appName", "/DDestination=$dist", "/DSetupName=$name")
if ($Development) { $defines += '/DDevelopment=1' }
& $iscc @defines (Join-Path $repo 'packaging/installer/VisionOverlay.iss')
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup -PathType Leaf)) { throw 'Inno Setup compilation failed.' }
$hash = (Get-FileHash -LiteralPath $setup).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$setup.sha256", "$hash  $name.exe"+[char]10)
@{name="$name.exe";version=$version;build_commit=$marker.build_commit;sha256=$hash;bytes=(Get-Item -LiteralPath $setup).Length} |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dist "$name.json") -Encoding UTF8
Write-Output "Installer: $setup"
Write-Output "Verified payload: $stage"
