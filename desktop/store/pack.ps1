# Packs the built app (target/release/tinyfloor-desktop.exe) as an MSIX for
# the Microsoft Store (docs/desktop.md). The package is left unsigned: the
# Store signs it once it passes certification. The identity and publisher
# are Partner Center's (Product identity); the defaults are for trying the
# package locally with -Register, which installs it from the staged folder
# (needs Developer Mode).
param(
  [Parameter(Mandatory)] [string] $Exe,
  [Parameter(Mandatory)] [string] $Out,
  [string] $Version,
  [string] $IdentityName = "TinyFloor.Test",
  [string] $Publisher = "CN=TinyFloorTest",
  [string] $PublisherDisplayName = "TinyFloor",
  [string] $Scheme = "tinyfloor",
  [string] $Stage = (Join-Path ([IO.Path]::GetTempPath()) "tinyfloor-msix"),
  [switch] $Register
)
$ErrorActionPreference = "Stop"
# Read here, not as the parameter's default: Windows PowerShell has no $PSScriptRoot there.
if (-not $Version) { $Version = (Get-Content "$PSScriptRoot/../src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).version }

# The Store wants four parts, the last 0.
$parts = $Version.Split(".")
while ($parts.Count -lt 4) { $parts += "0" }
$Version = ($parts[0..2] + "0") -join "."

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
if (-not $sdk) { throw "Windows SDK (makeappx) not found" }
$bin = $sdk.DirectoryName

if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Force "$Stage/Assets" | Out-Null
Copy-Item $Exe "$Stage/tinyfloor-desktop.exe"
Copy-Item "$PSScriptRoot/Assets/*" "$Stage/Assets"
$manifest = (Get-Content "$PSScriptRoot/AppxManifest.xml" -Raw).
  Replace("{IDENTITY_NAME}", $IdentityName).
  Replace("{PUBLISHER}", [Security.SecurityElement]::Escape($Publisher)).
  Replace("{PUBLISHER_DISPLAY_NAME}", [Security.SecurityElement]::Escape($PublisherDisplayName)).
  Replace("{VERSION}", $Version).
  Replace("{SCHEME}", $Scheme)
Set-Content "$Stage/AppxManifest.xml" $manifest -Encoding utf8

# The icons' sizes and scales, for Windows to pick from.
$config = Join-Path ([IO.Path]::GetTempPath()) "tinyfloor-priconfig.xml"
& "$bin/makepri.exe" createconfig /cf $config /dq en-US /pv 10.0.0 /o | Out-Null
if ($LASTEXITCODE) { throw "makepri createconfig failed" }
& "$bin/makepri.exe" new /pr $Stage /cf $config /of "$Stage/resources.pri" /o | Out-Null
if ($LASTEXITCODE) { throw "makepri new failed" }

if ($Register) {
  Add-AppxPackage -Register "$Stage/AppxManifest.xml"
  "registered $IdentityName $Version from $Stage"
  return
}
& "$bin/makeappx.exe" pack /d $Stage /p $Out /o | Out-Null
if ($LASTEXITCODE) { throw "makeappx pack failed" }
"packed $Out ($Version)"
