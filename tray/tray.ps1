# The borges-android tray icon: its menu lists the phones adb sees (cable or Wi-Fi) and shows each one's screen
# in a scrcpy window, brought to the front, or opened by the borges-android server when there is none. Every 2 s
# it writes where each window is (state\tray.json), so the server reopens a window where the user left it.
# The Task Scheduler task "borges-android bandeja" (install-tray.ps1) starts it at logon; README.md has the rest.
# Needs Windows PowerShell 5.1 (powershell.exe): its menu classes are not in PowerShell 7.
#   tray.ps1 [-HomeDir <installation folder>] [-Node <path of node.exe>]
# -HomeDir: default BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android. -Node: the node that runs the
# server; default node.exe on the PATH.
param(
    [string]$HomeDir = '',
    [string]$Node = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # no console to draw progress in
$LibPath = Join-Path $PSScriptRoot 'phones.ps1'
. $LibPath
$HomeDir = Get-TrayHome $HomeDir
Initialize-TrayHome $HomeDir
if ($PSVersionTable.PSEdition -eq 'Core') {
    Write-TrayLog 'o ícone precisa do Windows PowerShell 5.1 (powershell.exe), não do PowerShell 7'
    exit 1
}
$TrayScript = $PSCommandPath
$StatePath = $BorgesTray.StatePath
$IconPath = Join-Path $PSScriptRoot 'phone.ico'

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Import-TrayWin

# One tray at a time. A second start asks the first one to show its menu, then leaves.
$created = $false
$single = [System.Threading.Mutex]::new($true, $BorgesTray.Mutex, [ref]$created)
$showSignal = [System.Threading.EventWaitHandle]::new($false, [System.Threading.EventResetMode]::AutoReset, $BorgesTray.ShowEvent)
$quitSignal = [System.Threading.EventWaitHandle]::new($false, [System.Threading.EventResetMode]::AutoReset, $BorgesTray.ExitEvent)
if (-not $created) {
    [void][BorgesAndroid.Tray.Win]::AllowSetForegroundWindow(-1)
    [void]$showSignal.Set()
    exit 0
}

[void][BorgesAndroid.Tray.Win]::SetProcessDPIAware()
[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::SetUnhandledExceptionMode([System.Windows.Forms.UnhandledExceptionMode]::CatchException)
try { [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = [System.Diagnostics.ProcessPriorityClass]::Normal } catch { }

$script:Known = [ordered]@{}   # config.json's phones: serial -> { Name; Model }, in the file's order
$script:Adb = ''
$script:ConfigError = ''
$script:ConfigNote = ''        # what the log last said about config.json
$script:NodePath = Resolve-TrayNode $Node
$script:Server = Get-TrayServerPath
$script:SerialById = [hashtable]::Synchronized(@{}) # "ip:port|transport_id" -> serial, asked once with getprop
$script:IdToSerial = @{}       # every adb id and mDNS address of the last read -> serial
$script:Phones = @()
$script:AdbError = ''
$script:ListedAt = [datetime]::MinValue
$script:WindowSerial = @{}     # scrcpy pid -> the serial it shows ('' when unknown)
$script:WindowCommand = @{}    # scrcpy pid -> its command line
$script:Placements = @{}       # serial -> @{ X; Y; W; H; At }: its window's client area and when it was seen there
$script:Opening = @{}          # serial -> when its open job was queued
$script:Jobs = New-Object System.Collections.ArrayList
$script:StateDirty = $false
$script:SaveError = ''         # the last error writing tray.json, logged once
$script:ShortcutPending = $false
$script:AutoStart = $false
$script:Ticks = 0
$script:InTick = $false
$ShowMenuMethod = [System.Windows.Forms.NotifyIcon].GetMethod('ShowContextMenu', [System.Reflection.BindingFlags]'Instance, NonPublic')
$OpenJobScript = {
    param($LibPath, $HomeDir, $Node, $Server, $Serial, $Name)
    . $LibPath
    Initialize-TrayHome $HomeDir
    Import-TrayWin
    Open-PhoneScreen -Serial $Serial -Name $Name -Node $Node -Server $Server -HomeDir $HomeDir
}.ToString()

function Read-State {
    $saved = Read-TrayState $StatePath
    $script:Placements = $saved.Placements
    $script:ShortcutPending = $saved.ShortcutPending
    if ($saved.Error) { Write-TrayLog "tray.json ilegível: $($saved.Error)" }
}

function Save-State {
    try {
        Save-TrayState $StatePath $script:Placements $script:ShortcutPending
        $script:StateDirty = $false
        $script:SaveError = ''
    } catch {
        if ($_.Exception.Message -ne $script:SaveError) { Write-TrayLog "tray.json: $($_.Exception.Message)" }
        $script:SaveError = $_.Exception.Message
    }
}

# config.json is read again for every menu and every "Abrir todos", so a name or an adb changed by hand shows
# at the next click. The log gets a line only when what it says about the file changes.
function Update-Config {
    $config = Read-TrayConfig (Get-TrayConfigPath $HomeDir)
    $script:Known = $config.Known
    $script:ConfigError = $config.Error
    $note = if ($config.Error) { $config.Error } elseif (-not $config.Exists) { "sem $($config.Path): usando o padrão" } else { '' }
    if ($note -ne $script:ConfigNote) {
        Write-TrayLog $(if ($note) { $note } else { "config.json lido: $($config.Path)" })
        $script:ConfigNote = $note
    }
    $adb = Resolve-TrayAdb $HomeDir $config.Adb
    if ($adb -ne $script:Adb) {
        Write-TrayLog "adb: $adb"
        $script:Adb = $adb
    }
}

function Show-Warning([string]$Title, [string]$Text) {
    if (-not $Text) { $Text = 'Mais detalhes em logs\tray.log, na pasta do borges-android.' }
    $notify.ShowBalloonTip(10000, (Limit-Text $Title 60), (Limit-Text $Text 250), [System.Windows.Forms.ToolTipIcon]::Warning)
}

function Show-Menu {
    if ($ShowMenuMethod) { [void]$ShowMenuMethod.Invoke($notify, $null) }
}

function Update-Phones {
    Update-Config
    try {
        $script:Phones = @(Get-Phones $script:Adb $script:Known $script:SerialById)
        $script:AdbError = ''
    } catch {
        $script:AdbError = $_.Exception.Message
        Write-TrayLog "lista: $($script:AdbError)"
        return
    }
    $map = @{}
    foreach ($phone in $script:Phones) { foreach ($id in $phone.Ids) { $map[[string]$id] = $phone.Serial } }
    $script:IdToSerial = $map
    $script:ListedAt = Get-Date
    foreach ($procId in @($script:WindowSerial.Keys)) {
        if (-not $script:WindowSerial[$procId] -and $script:WindowCommand[$procId]) {
            $script:WindowSerial[$procId] = [string](Resolve-WindowSerial $script:WindowCommand[$procId] $script:IdToSerial $script:Known)
        }
    }
}

# Which phone each scrcpy window shows (the tray's, an agent's or one the user opened), and where it is.
function Update-Windows {
    $alive = @{}
    foreach ($process in [System.Diagnostics.Process]::GetProcessesByName('scrcpy')) {
        $procId = $process.Id
        $process.Dispose()
        $alive[$procId] = $true
        if (-not $script:WindowCommand.ContainsKey($procId)) {
            $row = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
            $script:WindowCommand[$procId] = [string]$row.CommandLine
            $script:WindowSerial[$procId] = [string](Resolve-WindowSerial $script:WindowCommand[$procId] $script:IdToSerial $script:Known)
        }
        $serial = $script:WindowSerial[$procId]
        if (-not $serial) { continue }
        $area = [BorgesAndroid.Tray.Win]::ClientArea([BorgesAndroid.Tray.Win]::MainWindow($procId))
        if ($null -eq $area -or $area[2] -lt 120 -or $area[3] -lt 120) { continue }
        $old = $script:Placements[$serial]
        if ($old -and $old.At -and $old.X -eq $area[0] -and $old.Y -eq $area[1] -and $old.W -eq $area[2] -and $old.H -eq $area[3]) { continue }
        $script:Placements[$serial] = @{ X = $area[0]; Y = $area[1]; W = $area[2]; H = $area[3]; At = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
        $script:StateDirty = $true
    }
    foreach ($procId in @($script:WindowCommand.Keys)) {
        if (-not $alive.ContainsKey($procId)) {
            $script:WindowCommand.Remove($procId)
            $script:WindowSerial.Remove($procId)
        }
    }
    $open = @($script:WindowSerial.Values | Where-Object { $_ } | Select-Object -Unique).Count
    $text = if ($open -eq 1) { 'Telas dos celulares: 1 aberta' } elseif ($open) { "Telas dos celulares: $open abertas" } else { 'Telas dos celulares' }
    if ($notify.Text -ne $text) { $notify.Text = $text }
}

function Get-OpenWindow([string]$Serial) {
    foreach ($procId in @($script:WindowSerial.Keys)) {
        if ($script:WindowSerial[$procId] -ne $Serial) { continue }
        $window = [BorgesAndroid.Tray.Win]::MainWindow([int]$procId)
        if ($window -ne [IntPtr]::Zero) { return $window }
    }
    [IntPtr]::Zero
}

function Add-MenuItem([string]$Text, $OnClick, [bool]$Enabled = $true, [bool]$Checked = $false, $Tag = $null) {
    $item = New-Object System.Windows.Forms.MenuItem $Text
    $item.Enabled = $Enabled
    $item.Checked = $Checked
    $item.Tag = $Tag
    if ($OnClick) { $item.add_Click($OnClick) }
    [void]$menu.MenuItems.Add($item)
}

function Update-Menu {
    Update-Phones
    Update-Windows
    $open = @($script:Phones | Where-Object { (Get-OpenWindow $_.Serial) -ne [IntPtr]::Zero } | ForEach-Object { $_.Serial })
    $plan = @(Get-MenuPlan $script:Phones $open @($script:Opening.Keys) $script:AdbError $script:ConfigError $script:AutoStart)
    $menu.MenuItems.Clear()
    foreach ($entry in $plan) {
        if ($entry.Text -eq '-') { [void]$menu.MenuItems.Add('-'); continue }
        $onClick = switch ($entry.Action) { 'phone' { $OnPhoneClick } 'all' { $OnOpenAll } 'autostart' { $OnAutoStart } 'quit' { $OnQuit } default { $null } }
        Add-MenuItem $entry.Text $onClick $entry.Enabled $entry.Checked $entry.Tag
    }
}

function Open-Phone([string]$Serial) {
    $window = Get-OpenWindow $Serial
    if ($window -ne [IntPtr]::Zero) {
        [void][BorgesAndroid.Tray.Win]::Bring($window)
        return
    }
    Start-OpenJob $Serial
}

function Open-AllPhones {
    if (((Get-Date) - $script:ListedAt).TotalSeconds -gt 10) { Update-Phones }
    foreach ($phone in $script:Phones) { if (Test-Openable $phone) { Open-Phone $phone.Serial } }
}

# One background job at a time (a pool of one runspace): each waits for its window before the next
# scrcpy starts, so two never start together.
function Start-OpenJob([string]$Serial) {
    if ($script:Opening.ContainsKey($Serial)) { return }
    $script:Opening[$Serial] = Get-Date
    $shell = [powershell]::Create()
    $shell.RunspacePool = $script:Pool
    $name = [string]($script:Phones | Where-Object { $_.Serial -eq $Serial } | Select-Object -First 1 -ExpandProperty Name)
    [void]$shell.AddScript($OpenJobScript).AddArgument($LibPath).AddArgument($HomeDir).AddArgument($script:NodePath).AddArgument($script:Server).AddArgument($Serial).AddArgument($name)
    [void]$script:Jobs.Add([pscustomobject]@{ Shell = $shell; Handle = $shell.BeginInvoke(); Serial = $Serial })
}

function Receive-Jobs {
    foreach ($job in @($script:Jobs)) {
        if (-not $job.Handle.IsCompleted) { continue }
        [void]$script:Jobs.Remove($job)
        $script:Opening.Remove($job.Serial)
        try {
            $output = $job.Shell.EndInvoke($job.Handle)
            foreach ($e in $job.Shell.Streams.Error) { Write-TrayLog "abrir $($job.Serial): $e" }
            Complete-Open $job.Serial ($output | Select-Object -Last 1)
        } catch {
            Write-TrayLog "abrir $($job.Serial) falhou: $($_.Exception.Message)"
            Show-Warning 'Não abri a tela do celular' $_.Exception.Message
        } finally {
            $job.Shell.Dispose()
        }
    }
}

function Complete-Open([string]$Serial, $Result) {
    if (-not $Result) {
        Show-Warning 'Não abri a tela do celular' 'A tarefa terminou sem resposta. Mais detalhes em logs\tray.log, na pasta do borges-android.'
        return
    }
    if ($Result.Pid) {
        $script:WindowSerial[[int]$Result.Pid] = $Serial
        if (-not $script:WindowCommand.ContainsKey([int]$Result.Pid)) { $script:WindowCommand[[int]$Result.Pid] = '' }
    }
    if ($Result.Ok) {
        $what = if ($Result.AlreadyOpen) { 'já estava aberta' } else { 'aberta' }
        $note = if ($Result.Error) { ", $($Result.Error)" } else { '' }
        Write-TrayLog "$($Result.Name): janela $what, pid $($Result.Pid)$note"
        if ($Result.Window -ne [IntPtr]::Zero) { [void][BorgesAndroid.Tray.Win]::Bring($Result.Window) }
        else { Show-Warning "A tela do $($Result.Name) ainda não apareceu" 'O scrcpy está abrindo. Se a janela não vier, veja logs\tray.log na pasta do borges-android.' }
        return
    }
    Write-TrayLog "$($Result.Name): não abriu: $($Result.Error)"
    Show-Warning "Não abri a tela do $($Result.Name)" $Result.Error
}

function Stop-Tray {
    $script:Timer.Stop()
    Write-TrayLog 'ícone fechado'
    $script:Context.ExitThread()
}

function Invoke-Tick {
    if ($script:InTick) { return }
    $script:InTick = $true
    try {
        $script:Ticks++
        Receive-Jobs
        if ($quitSignal.WaitOne(0)) { Stop-Tray; return }
        if ($showSignal.WaitOne(0)) { Show-Menu }
        if ($script:Ticks % 2 -eq 0) { Update-Windows }
        if ($script:StateDirty) { Save-State }
    } finally {
        $script:InTick = $false
    }
}

$OnPhoneClick = {
    param($source, $e)
    try { Open-Phone ([string]$source.Tag) } catch { Write-TrayLog "clique: $($_.Exception.Message)" }
}
$OnOpenAll = {
    param($source, $e)
    try { Open-AllPhones } catch { Write-TrayLog "abrir todos: $($_.Exception.Message)" }
}
$OnAutoStart = {
    param($source, $e)
    try {
        Set-AutoStart (-not $script:AutoStart) $TrayScript $HomeDir $Node
        $script:AutoStart = Test-AutoStart
        Write-TrayLog "início automático: $(if ($script:AutoStart) { 'ligado' } else { 'desligado' })"
    } catch {
        Write-TrayLog "início automático: $($_.Exception.Message)"
        Show-Warning 'Não mudei o início automático' $_.Exception.Message
    }
}
$OnQuit = {
    param($source, $e)
    try { Stop-Tray } catch { Write-TrayLog "sair: $($_.Exception.Message)" }
}

$notify = $null
try {
    Read-State
    Update-Config
    if (-not (Test-Path -LiteralPath $IconPath)) { Save-PhoneIcon $IconPath }
    $iconSize = [System.Windows.Forms.SystemInformation]::SmallIconSize
    $menu = New-Object System.Windows.Forms.ContextMenu
    $menu.add_Popup({ try { Update-Menu } catch { Write-TrayLog "menu: $($_.Exception.Message)" } })
    $notify = New-Object System.Windows.Forms.NotifyIcon
    $notify.Icon = New-Object System.Drawing.Icon($IconPath, $iconSize.Width, $iconSize.Height)
    $notify.Text = 'Telas dos celulares'
    $notify.ContextMenu = $menu
    $notify.add_MouseClick({
            param($source, $e)
            if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { try { Show-Menu } catch { Write-TrayLog "menu: $($_.Exception.Message)" } }
        })

    $sessionState = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
    $sessionState.ExecutionPolicy = [Microsoft.PowerShell.ExecutionPolicy]::Bypass
    $script:Pool = [runspacefactory]::CreateRunspacePool(1, 1, $sessionState, $Host)
    $script:Pool.Open()

    $script:Timer = New-Object System.Windows.Forms.Timer
    $script:Timer.Interval = 1000
    $script:Timer.add_Tick({ try { Invoke-Tick } catch { Write-TrayLog "relógio: $($_.Exception.Message)" } })
    [System.Windows.Forms.Application]::add_ThreadException({ param($source, $e) Write-TrayLog "erro: $($e.Exception.Message)" })

    $script:AutoStart = Test-AutoStart
    $fromClaude = Test-StartedByClaudeApp
    Write-TrayLog ("ícone aberto, pasta $HomeDir" + $(if ($fromClaude) { ', pelo app do Claude: AppData virtualizado, sem atalho no menu Iniciar' } else { '' }))
    if (-not (Test-PathSafe $script:NodePath)) { Write-TrayLog "node.exe não encontrado$(if ($script:NodePath) { " em $($script:NodePath)" } else { ' no PATH' }): passe -Node ao ícone (install-tray.ps1 -Node)" }
    if (-not (Test-Path -LiteralPath $script:Server)) { Write-TrayLog "servidor não encontrado: $($script:Server)" }
    # install-tray.ps1 leaves the shortcut to the tray when it runs inside the Claude app (see Test-StartedByClaudeApp).
    if ($script:ShortcutPending -and -not $fromClaude) {
        try {
            New-StartMenuShortcut $TrayScript $HomeDir $Node $IconPath
            $script:ShortcutPending = $false
            Save-State
            Write-TrayLog "atalho no menu Iniciar: $(Get-StartMenuShortcutPath)"
        } catch {
            Write-TrayLog "atalho no menu Iniciar: $($_.Exception.Message)"
        }
    }
    $notify.Visible = $true
    Update-Windows
    $script:Timer.Start()
    $script:Context = New-Object System.Windows.Forms.ApplicationContext
    [System.Windows.Forms.Application]::Run($script:Context)
} catch {
    Write-TrayLog "o ícone parou: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)"
} finally {
    if ($script:StateDirty) { Save-State }
    if ($notify) { $notify.Visible = $false; $notify.Dispose() }
    if ($script:Pool) { $script:Pool.Close() }
    try { $single.ReleaseMutex() } catch { }
}
