# Builds drag.exe and, with -Tests, tests\bin\unit.exe and tests\bin\e2e.exe. No Visual Studio needed: it uses the
# Roslyn csc of the Visual Studio Build Tools when they are installed, else the csc that ships with Windows in the
# .NET Framework 4.x (C# 5). The code is kept to C# 5 (/langversion:5 in both) so either one compiles it.
#   powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 [-Out <dir>] [-Tests] [-Csc <csc.exe>]
#   -Out    folder for drag.exe (default: bin next to this script). The tests always go to tests\bin.
#   -Csc    this compiler instead of looking for one.
param(
    [string]$Out = '',
    [switch]$Tests,
    [string]$Csc = ''
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$src = Join-Path $root 'src'
$tst = Join-Path $root 'tests'
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'

function Find-Csc {
    if ($Csc) {
        if (-not (Test-Path -LiteralPath $Csc -PathType Leaf)) { throw "Não achei o compilador $Csc." }
        return (Resolve-Path -LiteralPath $Csc).ProviderPath
    }
    if (${env:ProgramFiles(x86)}) {
        $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
        if (Test-Path -LiteralPath $vswhere) {
            $found = & $vswhere -latest -products * -find 'MSBuild\**\Roslyn\csc.exe' | Select-Object -First 1
            if ($found -and (Test-Path -LiteralPath $found)) { return $found }
        }
    }
    $framework = Join-Path $fx 'csc.exe'
    if (Test-Path -LiteralPath $framework) { return $framework }
    throw "Não achei um compilador C#. O Windows traz um em $framework, com o .NET Framework 4."
}

# Compiles into a scratch folder beside the output, then swaps the exe in. A copy that is running keeps its exe open:
# Windows lets us rename that file, not replace it, so the old one moves aside and goes away on a later build.
function Build([string]$name, [string]$outDir, [string]$target, [string[]]$sources) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    $scratch = Join-Path $outDir ('.build-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $scratch | Out-Null
    $dest = Join-Path $outDir "$name.exe"
    try {
        $built = Join-Path $scratch "$name.exe"
        $cscArgs = $common + @("/target:$target", "/out:$built") + $sources
        & $cscExe @cscArgs
        if ($LASTEXITCODE -ne 0) { throw "A compilação de $name.exe falhou." }
        if (Test-Path -LiteralPath $dest) {
            try { Remove-Item -LiteralPath $dest -Force -ErrorAction Stop }
            catch { Rename-Item -LiteralPath $dest -NewName ("$name.old-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.exe') }
        }
        Move-Item -LiteralPath $built -Destination $dest
    } finally {
        Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
    }
    Get-ChildItem -LiteralPath $outDir -Filter "$name.old-*.exe" | ForEach-Object {
        try { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction Stop } catch { }
    }
    Write-Host ("ok  " + $dest)
}

if (-not (Test-Path -LiteralPath (Join-Path $src 'Program.cs'))) { throw "Falta o código em $src." }
$cscExe = Find-Csc
Write-Host ("compilador: " + $cscExe)
$common = @(
    '/nologo', '/noconfig', '/langversion:5', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001', '/utf8output', '/warn:4',
    "/win32manifest:$src\app.manifest",
    "/r:$fx\System.dll", "/r:$fx\System.Core.dll", "/r:$fx\System.Drawing.dll", "/r:$fx\System.Management.dll",
    "/r:$fx\System.Web.Extensions.dll"
)
$bin = if ($Out) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out) } else { Join-Path $root 'bin' }
$pure = 'Media.cs', 'Scrcpy.cs', 'Options.cs', 'Layout.cs', 'DropDates.cs', 'Log.cs', 'Loop.cs' | ForEach-Object { Join-Path $src $_ }
$phone = 'Adb.cs', 'Phone.cs' | ForEach-Object { Join-Path $src $_ }

Build 'drag' $bin 'winexe' @(Get-ChildItem -LiteralPath $src -Filter *.cs | ForEach-Object { $_.FullName })
if ($Tests) {
    $tbin = Join-Path $tst 'bin'
    Build 'unit' $tbin 'exe' (@(Join-Path $tst 'Unit.cs') + $pure)
    Build 'e2e' $tbin 'exe' (@(Join-Path $tst 'E2E.cs') + $pure + $phone)
}
