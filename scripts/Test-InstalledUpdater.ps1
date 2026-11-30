#requires -Version 5.1
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Update-Installed.ps1') -Library
function Fixture([string]$Tag, [bool]$Beta) {
    $name = 'VisionOverlay-' + $Tag.Substring(1) + '-windows-x64-setup.exe'
    @{
        tag_name=$Tag; prerelease=$Beta; draft=$false; assets=@(@{
            name=$name; state='uploaded'; size=7; digest='sha256:'+('a'*64)
            browser_download_url="https://github.com/w1ldy0uth/vision-overlay/releases/download/$Tag/$name"
        })
    }
}
function Expect($Actual, $Expected) { if ($Actual -ne $Expected) { throw "Expected '$Expected', got '$Actual'." } }
$versions = @((Fixture 'v0.2.0-beta.10' $true),(Fixture 'v0.2.0-beta.2' $true),(Fixture 'v0.1.9' $false))
Expect (Find-SetupRelease $versions '0.2.0-beta.1').Release.tag_name 'v0.2.0-beta.10'
Expect (Find-SetupRelease $versions '0.2.0-beta.10') $null
Expect (Find-SetupRelease $versions '0.1.8').Release.tag_name 'v0.1.9'
$draft = Fixture 'v99.0.0' $false
$draft.draft = $true
Expect (Find-SetupRelease @($draft) '0.2.0-beta.2') $null
$bad = Fixture 'v0.3.0' $false
$bad.assets[0].browser_download_url = 'https://example.org/setup.exe'
Expect (Find-SetupRelease @($bad) '0.2.0-beta.2') $null
$bad = Fixture 'v0.3.0' $false
$bad.assets[0].digest = $null
Expect (Find-SetupRelease @($bad) '0.2.0-beta.2') $null
Expect (Find-SetupRelease @((Fixture 'v0.2.0' $false)) '0.2.0-beta.10').Release.tag_name 'v0.2.0'
$fixture = [IO.Path]::GetTempFileName()
try {
    [IO.File]::WriteAllText($fixture, 'setup')
    $sha = (Get-FileHash -LiteralPath $fixture).Hash.ToLowerInvariant()
    $file = Open-VerifiedSetup $fixture "sha256:$sha"
    $file.Dispose()
    $rejected = $false
    try { (Open-VerifiedSetup $fixture ('sha256:'+('0'*64))).Dispose() }
    catch { $rejected = $true }
    Expect $rejected $true
} finally { Remove-Item -LiteralPath $fixture }
Write-Output 'Installed updater release selection and SHA256 verification passed.'
