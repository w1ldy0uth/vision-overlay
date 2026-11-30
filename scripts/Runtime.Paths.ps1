# Resolve program files and writable data consistently for all packaged scripts.
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$installed = $false
if ((Split-Path $projectRoot -Leaf) -eq 'components' -and
    ((Test-Path -LiteralPath (Join-Path $projectRoot '../installed.json')) -or
     (Test-Path -LiteralPath (Join-Path $projectRoot '../portable.json')))) {
    $projectRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot '..'))
    $installed = Test-Path -LiteralPath (Join-Path $projectRoot 'installed.json') -PathType Leaf
    if ($installed) {
        if (!$env:LOCALAPPDATA -or ![IO.Path]::IsPathRooted($env:LOCALAPPDATA)) { throw 'LocalAppData is unavailable.' }
        $package = Get-Content -LiteralPath (Join-Path $projectRoot 'installed.json') -Raw | ConvertFrom-Json
        $profileDirectory = if ($package.build_commit -ceq 'development') { 'VisionOverlayDevelopment' } else { 'VisionOverlay' }
        $dataRoot = Join-Path $env:LOCALAPPDATA $profileDirectory
    } else {
        $dataRoot = Join-Path $projectRoot 'data'
    }
    $binaryRoot = Join-Path $projectRoot 'components'
} else {
    $dataRoot = Join-Path $projectRoot 'local-data'
    $binaryRoot = Join-Path $projectRoot 'target/debug'
}
$captureOwnerKey = if ($installed) { $projectRoot + '|' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value } else { $projectRoot }
