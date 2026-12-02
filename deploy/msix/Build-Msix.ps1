<#
.SYNOPSIS
    Buduje pakiet MSIX (Windows x64, self-contained) w dist\msix-<commit>.

.DESCRIPTION
    Bez -CertificateThumbprint pakiet jest niepodpisany: instaluje się go na Windows 11 w PowerShellu administratora
    poleceniem Add-AppxPackage -AllowUnsigned. Z certyfikatem (Cert:\CurrentUser\My) pakiet jest podpisany i można go
    instalować dwuklikiem na komputerach, które ufają temu certyfikatowi.
    Wymaga .NET SDK i Windows SDK (makeappx, signtool).

.EXAMPLE
    .\Build-Msix.ps1
.EXAMPLE
    .\Build-Msix.ps1 -CertificateThumbprint 0123456789ABCDEF...
#>
param([string]$CertificateThumbprint)
$ErrorActionPreference = "Stop"

$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$commit = git -C $root rev-parse --short HEAD
# Windows aktualizuje pakiet tylko do wyższej wersji – rośnie z liczbą commitów.
$version = "1.0.$(git -C $root rev-list --count HEAD).0"
$out = Join-Path $root "dist\msix-$commit"
$layout = Join-Path $out "layout"
$msix = Join-Path $out "TeacherHelp-$version-x64.msix"
$build = Join-Path ([IO.Path]::GetTempPath()) "teacherhelp-msix-$PID"

# PowerShell nie przerywa po błędzie programu – sprawdzamy kod wyjścia.
function Invoke-Tool([string]$exe, [string[]]$arguments) {
    & $exe @arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "$exe zakończył się kodem $LASTEXITCODE" }
}
function Find-SdkTool([string]$name) {
    $tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\$name" -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
    if (-not $tool) { throw "Brak $name – zainstaluj Windows SDK." }
    $tool.FullName
}

if ($CertificateThumbprint) {
    $publisher = (Get-Item "Cert:\CurrentUser\My\$CertificateThumbprint").Subject
} else {
    # Ten OID jest wymagany w niepodpisanych pakietach.
    $publisher = "CN=Teacher Help, OID.2.25.311729368913984317654407730594956997722=1"
}

if (Test-Path $layout) { Remove-Item -Recurse -Force $layout }
New-Item -ItemType Directory -Force "$layout\Assets" | Out-Null

try {
    foreach ($project in "TeacherHelp\TeacherHelp.csproj", "deploy\msix\Launcher\Launcher.csproj") {
        Invoke-Tool dotnet @("publish", "$root\$project", "-c", "Release", "-r", "win-x64", "--self-contained",
            "--artifacts-path", $build, "-o", $layout, "-v", "q", "--nologo")
    }
} finally {
    if (Test-Path $build) { Remove-Item -Recurse -Force $build }
}
# Lokalne ustawienia (hasło!) nie mogą trafić do pakietu.
Remove-Item "$layout\appsettings*.json", "$layout\web.config", "$layout\*.pdb" -ErrorAction SilentlyContinue

Add-Type -AssemblyName System.Drawing
foreach ($logo in @{ StoreLogo = 50; Square44 = 44; Square150 = 150 }.GetEnumerator()) {
    $size = $logo.Value
    $bitmap = New-Object Drawing.Bitmap $size, $size
    $g = [Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = "AntiAlias"
    $g.TextRenderingHint = "AntiAlias"
    $g.Clear([Drawing.Color]::FromArgb(47, 111, 223))
    $font = New-Object Drawing.Font "Segoe UI", ([single]($size * 0.6)), ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)
    $format = New-Object Drawing.StringFormat
    $format.Alignment = "Center"
    $format.LineAlignment = "Center"
    $g.DrawString("L", $font, [Drawing.Brushes]::White, (New-Object Drawing.RectangleF 0, 0, $size, $size), $format)
    $bitmap.Save("$layout\Assets\$($logo.Key).png", [Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bitmap.Dispose()
}

$manifest = [IO.File]::ReadAllText("$PSScriptRoot\AppxManifest.xml").
    Replace("__VERSION__", $version).Replace("__PUBLISHER__", [Security.SecurityElement]::Escape($publisher))
[IO.File]::WriteAllText("$layout\AppxManifest.xml", $manifest, (New-Object Text.UTF8Encoding $false))

Invoke-Tool (Find-SdkTool makeappx.exe) @("pack", "/o", "/h", "SHA256", "/d", $layout, "/p", $msix)
if ($CertificateThumbprint) {
    Invoke-Tool (Find-SdkTool signtool.exe) @("sign", "/fd", "SHA256", "/sha1", $CertificateThumbprint, $msix)
}
Remove-Item -Recurse -Force $layout
Write-Host "Gotowe: $msix"
