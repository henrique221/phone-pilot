# Installs, updates or removes drag.exe, which dates now the photos and videos dropped on a phone's scrcpy window so
# they show first in the gallery. It runs from <home>\app\drag\bin, started by the scheduled task "borges-android
# arrastar" 15 s after sign-in.
#   install-drag.ps1 [-HomeDir <dir>] [-Exe <drag.exe>] [-NoStart]   install or update, and start it now
#   install-drag.ps1 [-HomeDir <dir>] -Remove                         close it and remove the task (files stay)
# -HomeDir: the borges-android folder (default: BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android).
# -Exe: a drag.exe already built, used instead of building one from src\ (built only when missing or older than the
# code). -NoStart: do not start it now; the task starts it at the next sign-in.
param(
    [string]$HomeDir = '',
    [string]$Exe = '',
    [switch]$NoStart,
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$TaskName = 'borges-android arrastar'
$ExitEvent = 'Local\BorgesAndroid.Drag.Exit'

if (-not $HomeDir) {
    $HomeDir = "$env:BORGES_ANDROID_HOME".Trim()
    if (-not $HomeDir) { $HomeDir = Join-Path $env:USERPROFILE '.borges-android' }
}
$HomeDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($HomeDir)
$BinDir = Join-Path $HomeDir 'app\drag\bin'
$Installed = Join-Path $BinDir 'drag.exe'

# The normal copy running from this installation. A test copy (--serial, --folder, --pasta) has its own exit event
# and is left alone.
function Get-DragProcesses {
    @(Get-CimInstance Win32_Process -Filter "Name='drag.exe'" | Where-Object {
        $_.ExecutablePath -eq $Installed -and $_.CommandLine -notmatch '\s--(serial|folder|pasta)\b'
    })
}

# Asks the normal copy to close through its exit event (from whatever folder it runs: only one runs at a time) and
# kills this installation's copy if it is still there 5 s later.
function Stop-Drag {
    try {
        $quit = [Threading.EventWaitHandle]::OpenExisting($ExitEvent)
        try { [void]$quit.Set() } finally { $quit.Dispose() }
    } catch { }
    for ($i = 0; $i -lt 10 -and (Get-DragProcesses); $i++) { Start-Sleep -Milliseconds 500 }
    Get-DragProcesses | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# True when drag.exe is missing or older than the code next to this script.
function Test-BuildNeeded {
    if (-not (Test-Path -LiteralPath $Installed)) { return $true }
    $built = (Get-Item -LiteralPath $Installed).LastWriteTimeUtc
    $code = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -File -ErrorAction SilentlyContinue) +
        @(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'build.ps1') -ErrorAction SilentlyContinue)
    return @($code | Where-Object { $_ -and $_.LastWriteTimeUtc -gt $built }).Count -gt 0
}

# Puts the new drag.exe in place. A test copy may still run from the old file: Windows lets us rename it, not replace it.
function Copy-Exe([string]$Source) {
    if ($Source -eq $Installed) { return }
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    if (Test-Path -LiteralPath $Installed) {
        try { Remove-Item -LiteralPath $Installed -Force -ErrorAction Stop }
        catch { Rename-Item -LiteralPath $Installed -NewName ('drag.old-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.exe') }
    }
    Copy-Item -LiteralPath $Source -Destination $Installed
    Get-ChildItem -LiteralPath $BinDir -Filter 'drag.old-*.exe' | ForEach-Object {
        try { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction Stop } catch { }
    }
}

# One argument for a command line, read back unchanged by Windows programs (a path cannot hold a quote).
function Format-Arg([string]$Value) { '"' + ($Value -replace '(\\+)$', '$1$1') + '"' }

if ($Remove) {
    Stop-Drag
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
    'Desligado: o drag.exe fechou e não abre mais sozinho.'
    return
}

# The new exe is ready before the running copy closes, so a failed build leaves that copy running.
$staging = Join-Path ([IO.Path]::GetTempPath()) ('borges-android-drag-' + [guid]::NewGuid().ToString('N'))
try {
    $new = $null
    if ($Exe) {
        if (-not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw "Não achei $Exe." }
        $new = (Resolve-Path -LiteralPath $Exe).ProviderPath
    } elseif (Test-BuildNeeded) {
        if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'src\Program.cs'))) {
            throw "Falta $Installed e não há código ao lado deste script para compilar. Use -Exe."
        }
        & (Join-Path $PSScriptRoot 'build.ps1') -Out $staging
        $new = Join-Path $staging 'drag.exe'
    }
    # With -NoStart and nothing new, a copy that is running stays as it is.
    if ($new -or -not $NoStart) { Stop-Drag }
    if ($new) { Copy-Exe $new }
} finally {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}

$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute (Format-Arg $Installed) -Argument ('--home ' + (Format-Arg $HomeDir)) -WorkingDirectory $BinDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay = 'PT15S'
# No time limit: by default a task is stopped after 72 h.
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 5
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force `
    -Description 'borges-android: põe a data de agora nas fotos e vídeos soltos na janela de um celular (scrcpy), para eles aparecerem primeiro na galeria.' | Out-Null
if ($NoStart) {
    'Pronto: o drag.exe abre sozinho quando você entrar no Windows.'
} else {
    Start-ScheduledTask -TaskName $TaskName
    'Pronto: o drag.exe está aberto e volta sozinho quando você entra no Windows.'
}
