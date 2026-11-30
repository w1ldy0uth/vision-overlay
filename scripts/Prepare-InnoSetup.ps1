#requires -Version 5.1
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../local-data/build-cache/inno-6.7.4'))
$compiler = Join-Path $root 'compiler/ISCC.exe'
if (Test-Path -LiteralPath $compiler -PathType Leaf) {
    Write-Output $compiler
    return
}
New-Item -ItemType Directory -Path $root -Force | Out-Null
$package = Join-Path $root 'innosetup-6.7.4.exe'
if (!(Test-Path -LiteralPath $package -PathType Leaf)) {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 90 -Uri 'https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe' -OutFile $package
}
if ((Get-FileHash -LiteralPath $package).Hash.ToLowerInvariant() -cne 'a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c') {
    throw 'Inno Setup SHA256 mismatch.'
}
$signature = Get-AuthenticodeSignature -LiteralPath $package
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Pyrsys B\.V\.') { throw 'Inno Setup signature could not be verified.' }
$install = Start-Process -FilePath $package -ArgumentList ('/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR="' + (Join-Path $root 'compiler') + '"') -WindowStyle Hidden -PassThru -Wait
if ($install.ExitCode -ne 0 -or !(Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "Could not provision Inno Setup (exit $($install.ExitCode))." }
Write-Output $compiler
