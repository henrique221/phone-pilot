# Turns the borges-android tray icon on: registers the Task Scheduler task "borges-android bandeja", which starts
# the icon at logon, makes the Start-menu shortcut "Celulares (borges-android)" and starts the icon now. A running
# icon is closed first, so the new code loads.
#   install-tray.ps1 [-HomeDir <folder>] [-Node <node.exe>]   install or update, then start the icon
#   install-tray.ps1 [-HomeDir <folder>] -NoStart             install or update; the icon starts at the next logon
#   install-tray.ps1 [-HomeDir <folder>] -Remove              close the icon, remove the task and the shortcut
# -HomeDir: the installation folder (default BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android); the task
# runs <HomeDir>\app\tray\tray.ps1, so copy tray\ there first. -Node: the node.exe the icon runs the server with;
# without it, the icon looks for node.exe on the PATH each time it starts.
param(
    [string]$HomeDir = '',
    [switch]$Remove,
    [switch]$NoStart,
    [string]$Node = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'phones.ps1')

$HomeDir = Get-TrayHome $HomeDir
Initialize-TrayHome $HomeDir
$TrayScript = Join-Path $HomeDir 'app\tray\tray.ps1'
$IconPath = Join-Path $HomeDir 'app\tray\phone.ico'
$ShortcutPath = Get-StartMenuShortcutPath
$FromClaude = Test-StartedByClaudeApp

# Asks the running icon to leave (it takes itself off the tray) and kills it only if it is still there after 5 s.
# Never Stop-ScheduledTask: it kills only the conhost around the icon, and the icon stays.
function Stop-RunningTray {
    if (-not (Get-TrayProcesses)) { return }
    try { [void][System.Threading.EventWaitHandle]::OpenExisting($BorgesTray.ExitEvent).Set() } catch { }
    for ($i = 0; $i -lt 10 -and (Get-TrayProcesses); $i++) { Start-Sleep -Milliseconds 500 }
    Get-TrayProcesses | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# The task's last run must have ended: with MultipleInstances IgnoreNew, a start while it still runs does nothing.
function Wait-TaskIdle {
    for ($i = 0; $i -lt 10; $i++) {
        $task = Get-ScheduledTask -TaskName $BorgesTray.TaskName -ErrorAction SilentlyContinue
        if (-not $task -or $task.State -ne 'Running') { return }
        Start-Sleep -Milliseconds 300
    }
}

# A process started by the Claude app writes AppData into a virtual folder that the Start menu never sees, so
# from there the shortcut is left to the icon, which the task starts outside the app (shortcutPending).
function Set-ShortcutPending([bool]$Pending) {
    $state = Read-TrayState $BorgesTray.StatePath
    if ($state.ShortcutPending -eq $Pending) { return }
    Save-TrayState $BorgesTray.StatePath $state.Placements $Pending
}

Stop-RunningTray
if ($Remove) {
    Unregister-TrayTask
    if (Test-Path -LiteralPath $ShortcutPath) { Remove-Item -LiteralPath $ShortcutPath -Force }
    Set-ShortcutPending $false
    Write-TrayLog 'install-tray.ps1 -Remove: ícone fechado, tarefa e atalho removidos'
    'Ícone removido: fechado, sem início automático e sem atalho no menu Iniciar.'
    if ($FromClaude) { 'Pelo app do Claude, o Windows pode manter o atalho. Se "Celulares (borges-android)" continuar no menu Iniciar, apague o atalho à mão.' }
    return
}

if (-not (Test-Path -LiteralPath $TrayScript)) {
    throw "Não achei $TrayScript. Copie a pasta tray do borges-android para app\tray antes de instalar o ícone."
}
Wait-TaskIdle
Register-TrayTask $TrayScript $HomeDir $Node
if ($FromClaude) {
    Set-ShortcutPending $true
} else {
    New-StartMenuShortcut $TrayScript $HomeDir $Node $IconPath
    Set-ShortcutPending $false
}
Write-TrayLog "install-tray.ps1: tarefa registrada, $(if ($FromClaude) { 'atalho fica para o ícone' } else { "atalho em $ShortcutPath" })"
if ($NoStart) {
    'Pronto: o ícone abre sozinho quando você entrar no Windows.'
    return
}
# The task starts the icon, not this script: started from here, it would run inside the Claude app when an agent
# installs, with AppData virtualized; the task runs it outside, under conhost --headless.
Start-ScheduledTask -TaskName $BorgesTray.TaskName
'Pronto: o ícone está na bandeja (em "Mostrar ícones ocultos", a setinha ao lado do relógio) e abre sozinho quando você entra no Windows.'
