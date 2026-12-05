# Shared code for the borges-android tray icon: config.json, the phones adb sees, the scrcpy window that shows
# each one, the tray's state file, the logon task, the Start-menu shortcut and the icon. tray.ps1, its
# background job and install-tray.ps1 dot-source this file; tests.ps1 tests what needs no phone and no window.
# Windows open through the borges-android server (`node server.mjs mirror <serial>`), the same code the MCP
# server runs before a tool touches a phone: one opener, with each phone's title and port range and a lock per
# phone, so the tray and an agent never open two windows for the same phone.

$BorgesTray = @{
    Folder       = $PSScriptRoot
    TaskName     = 'borges-android bandeja'
    ShortcutName = 'Celulares (borges-android).lnk'
    Mutex        = 'Local\BorgesAndroid.Tray'
    ExitEvent    = 'Local\BorgesAndroid.Tray.Exit'
    ShowEvent    = 'Local\BorgesAndroid.Tray.Show'
    MdnsId       = '^adb-(.+)-[^-.]+\._adb-tls-connect\._tcp\.?$'
    StateRank    = @{ 'device' = 0; 'unauthorized' = 1; 'authorizing' = 2; 'connecting' = 3; 'offline' = 4 }
    HomeDir      = ''
    LogPath      = ''
    StatePath    = ''
}

function Import-TrayWin {
    if (-not ('BorgesAndroid.Tray.Win' -as [type])) { Add-Type -Path (Join-Path $BorgesTray.Folder 'Win.cs') }
}

# --- The installation folder, its files and config.json.

# -HomeDir, then BORGES_ANDROID_HOME, then %USERPROFILE%\.borges-android: the rule of the server
# (server/lib/config.mjs) and of the installer. No trailing backslash.
function Get-TrayHome([string]$HomeDir, [string]$EnvHome = $env:BORGES_ANDROID_HOME, [string]$UserProfile = $env:USERPROFILE) {
    foreach ($dir in $HomeDir, $EnvHome) {
        if (-not $dir -or -not $dir.Trim()) { continue }
        $full = [IO.Path]::GetFullPath($dir.Trim())
        if ($full.Length -gt 3) { $full = $full.TrimEnd('\') }
        return $full
    }
    Join-Path $UserProfile '.borges-android'
}

# Makes state\ and logs\ and points the log and the state file there.
function Initialize-TrayHome([string]$HomeDir) {
    foreach ($name in 'state', 'logs') { [void][IO.Directory]::CreateDirectory((Join-Path $HomeDir $name)) }
    $BorgesTray.HomeDir = $HomeDir
    $BorgesTray.LogPath = Join-Path $HomeDir 'logs\tray.log'
    $BorgesTray.StatePath = Join-Path $HomeDir 'state\tray.json'
}

# logs\tray.log, moved to tray.log.1 past 256 KB.
function Write-TrayLog([string]$Text) {
    $file = $BorgesTray.LogPath
    if (-not $file) { return }
    try {
        if ((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt 256KB) { Move-Item -Force -LiteralPath $file -Destination "$file.1" }
        $line = '{0:yyyy-MM-dd HH:mm:ss} [{1}] {2}' -f (Get-Date), $PID, $Text
        [IO.File]::AppendAllText($file, "$line`r`n", [Text.UTF8Encoding]::new($false))
    } catch {
        # a missing log line is no reason to stop
    }
}

function Test-PathSafe([string]$Path) {
    if (-not $Path -or -not $Path.Trim()) { return $false }
    try { Test-Path -LiteralPath $Path } catch { $false }
}

# BORGES_ANDROID_CONFIG, else <home>\config.json, as the server reads it.
function Get-TrayConfigPath([string]$HomeDir, [string]$EnvConfig = $env:BORGES_ANDROID_CONFIG) {
    if ($EnvConfig -and $EnvConfig.Trim()) { return $EnvConfig.Trim() }
    Join-Path $HomeDir 'config.json'
}

function ConvertTo-ConfigText($Value) {
    if ($null -eq $Value) { return '' }
    ([string]$Value).Trim()
}

# config.json's phones[] as serial -> { Name; Model }, in the file's order. Same rules as normalizePhones in
# server/lib/config.mjs: no serial or a repeated one is skipped; the name falls back to the model, then the serial.
function ConvertTo-KnownPhones($List) {
    $known = [ordered]@{}
    if ($List -isnot [System.Collections.IList]) { return $known }
    foreach ($phone in $List) {
        if ($phone -isnot [System.Management.Automation.PSCustomObject]) { continue }
        $serial = ConvertTo-ConfigText $phone.serial
        if (-not $serial -or $known.Contains($serial)) { continue }
        $model = ConvertTo-ConfigText $phone.model
        $name = ConvertTo-ConfigText $phone.name
        if (-not $name) { $name = if ($model) { $model } else { $serial } }
        $known[$serial] = [pscustomobject]@{ Name = $name; Model = $model }
    }
    $known
}

# What the tray needs from config.json: the adb path and the configured phones. Never throws: a missing file
# gives the defaults; a broken one gives the defaults and an Error to log, as the server does.
function Read-TrayConfig([string]$Path) {
    $config = [pscustomobject]@{ Path = $Path; Exists = $false; Error = ''; Adb = ''; Known = [ordered]@{} }
    if (-not (Test-PathSafe $Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $config }
    $config.Exists = $true
    try {
        $text = [IO.File]::ReadAllText($Path)
        if (-not $text.Trim()) { throw 'arquivo vazio' }
        $raw = ConvertFrom-Json -InputObject $text -ErrorAction Stop
    } catch {
        $config.Error = "config.json inválido ($($_.Exception.Message)); usando o padrão."
        return $config
    }
    if ($raw -isnot [System.Management.Automation.PSCustomObject]) { return $config }
    $config.Adb = ConvertTo-ConfigText $raw.adb
    $config.Known = ConvertTo-KnownPhones $raw.phones
    $config
}

# adb in the order of resolveTool (server/lib/config.mjs): BORGES_ADB, config.json's adb when the file exists,
# the copy the installer put in <home>\tools, then the PATH. The tray and the server must run the same adb: an
# adb of another version kills the running adb server, and every connection to the phones with it.
function Resolve-TrayAdb([string]$HomeDir, [string]$ConfigAdb, [string]$EnvAdb = $env:BORGES_ADB) {
    if ($EnvAdb -and $EnvAdb.Trim()) { return $EnvAdb.Trim() }
    if ($ConfigAdb -and (Test-PathSafe $ConfigAdb.Trim())) { return $ConfigAdb.Trim() }
    $bundled = Join-Path $HomeDir 'tools\platform-tools\adb.exe'
    if (Test-PathSafe $bundled) { return $bundled }
    'adb'
}

# -Node when given, else node.exe on the PATH; '' when there is none, and a click then says so.
function Resolve-TrayNode([string]$Node) {
    $wanted = if ($Node) { $Node.Trim() } else { '' }
    if ($wanted -and (Test-PathSafe $wanted)) { return $wanted }
    $found = Get-Command $(if ($wanted) { $wanted } else { 'node.exe' }) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.Path }
    $wanted
}

# The server sits beside this folder: tray\ and server\ in the repository, app\tray and app\server installed.
function Get-TrayServerPath { Join-Path (Split-Path $BorgesTray.Folder) 'server\server.mjs' }

# --- adb: the phones, by cable and by Wi-Fi.

# Runs adb and returns its output, giving up after $Seconds: an "adb connect" to a dead address hangs.
function Invoke-Adb([string]$Adb, [string[]]$Arguments, [int]$Seconds = 5) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $Adb
    $info.Arguments = ($Arguments | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    try {
        $process = [System.Diagnostics.Process]::Start($info)
    } catch {
        return [pscustomobject]@{ Ok = $false; Out = ''; Err = "não consegui rodar o adb ($Adb): $($_.Exception.GetBaseException().Message)" }
    }
    try {
        $out = $process.StandardOutput.ReadToEndAsync()
        $err = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($Seconds * 1000)) {
            try { $process.Kill() } catch { }
            return [pscustomobject]@{ Ok = $false; Out = ''; Err = "o adb não respondeu em $Seconds s" }
        }
        # When adb starts its server, the server may inherit the pipe: do not wait for it.
        $text = if ($out.Wait(1500)) { $out.Result } else { '' }
        $errText = if ($err.Wait(500)) { $err.Result } else { '' }
        [pscustomobject]@{ Ok = ($process.ExitCode -eq 0); Out = $text; Err = $errText }
    } finally {
        $process.Dispose()
    }
}

function Get-LinkKind([string]$Id) {
    if ($Id -match $BorgesTray.MdnsId -or $Id -like '*._adb-tls-connect.*' -or $Id -match ':\d+$') { return 'wifi' }
    if ($Id -match '^emulator-\d+$') { return 'emulator' }
    'usb'
}

# The phone's own serial when the adb id carries it (USB, or the mDNS name); an ip:port does not.
function Get-SerialFromId([string]$Id) {
    if ($Id -match $BorgesTray.MdnsId) { return $Matches[1] }
    if ((Get-LinkKind $Id) -eq 'wifi') { return $null }
    $Id
}

# Lines of "adb devices -l": "R5CT11111111  device usb:1-4 product:x model:SM_A546E device:y transport_id:2".
function ConvertFrom-AdbDevices([string]$Text) {
    $fields = 'usb', 'product', 'model', 'device', 'transport_id'
    foreach ($raw in ($Text -split "`r?`n")) {
        $line = $raw.Trim()
        if (-not $line -or $line.StartsWith('List of devices') -or $line.StartsWith('*') -or $line.StartsWith('adb ')) { continue }
        $words = @($line -split '\s+')
        $state = @()
        $props = @{}
        foreach ($word in ($words | Select-Object -Skip 1)) {
            $i = $word.IndexOf(':')
            if ($i -gt 0 -and $fields -contains $word.Substring(0, $i)) { $props[$word.Substring(0, $i)] = $word.Substring($i + 1) }
            elseif ($props.Count -eq 0) { $state += $word }
        }
        [pscustomobject]@{
            Id          = $words[0]
            State       = if ($state) { $state -join ' ' } else { 'unknown' }
            Kind        = Get-LinkKind $words[0]
            Serial      = Get-SerialFromId $words[0]
            Model       = [string]$props['model']
            TransportId = [string]$props['transport_id']
        }
    }
}

# "adb mdns services": "adb-R5CT11111111-AbCdEf	_adb-tls-connect._tcp	192.0.2.9:42155".
function ConvertFrom-AdbMdns([string]$Text) {
    foreach ($raw in ($Text -split "`r?`n")) {
        $cols = @($raw.Trim() -split '\s+')
        if ($cols.Count -lt 3 -or -not $cols[1].StartsWith('_adb')) { continue }
        [pscustomobject]@{
            Instance = $cols[0]
            Type     = $cols[1].TrimEnd('.')
            Address  = $cols[2]
            Serial   = if ($cols[0] -match '^adb-(.+)-[^-]+$') { $Matches[1] } else { $null }
        }
    }
}

# The name in config.json; a phone not in it goes by its model.
function Get-PhoneName([string]$Serial, [string]$Model, $Known) {
    if ($null -ne $Known -and $Serial -and $Known.Contains($Serial)) { return $Known[$Serial].Name }
    if ($Model) { return ($Model -replace '_', '-') }
    $Serial
}

# adb's links grouped by phone (USB and Wi-Fi of one phone become one), a working link first, USB before
# Wi-Fi. Configured phones that only announce wireless debugging on mDNS come with State "wifi-available".
# Configured phones first, in config.json's order; then the others by name.
function Group-Phones($Links, $Services, $Known) {
    if ($null -eq $Known) { $Known = [ordered]@{} }
    $Links = @($Links | Where-Object { $_ })
    $Services = @($Services | Where-Object { $_ -and $_.Type -eq '_adb-tls-connect._tcp' })
    $phones = New-Object System.Collections.Generic.List[object]
    foreach ($group in ($Links | Group-Object { if ($_.Serial) { $_.Serial } else { $_.Id } })) {
        $sorted = @($group.Group | Sort-Object { $r = $BorgesTray.StateRank[$_.State]; if ($null -eq $r) { 5 } else { $r } }, { if ($_.Kind -eq 'usb') { 0 } else { 1 } })
        $best = $sorted[0]
        $serial = $group.Name
        $model = [string]($sorted | Where-Object { $_.Model } | Select-Object -First 1 -ExpandProperty Model)
        $ads = @($Services | Where-Object { $_.Serial -eq $serial })
        $phones.Add([pscustomobject]@{
                Serial  = $serial
                Name    = Get-PhoneName $serial $model $Known
                Model   = $model
                State   = $best.State
                Link    = switch ($best.Kind) { 'usb' { 'USB' } 'wifi' { 'Wi-Fi' } default { $best.Kind } }
                Id      = $best.Id
                Ids     = @(@($serial) + @($sorted | ForEach-Object { $_.Id }) + @($ads | ForEach-Object { $_.Address; "$($_.Instance)._adb-tls-connect._tcp" }) | Where-Object { $_ } | Select-Object -Unique)
                Address = [string]($ads | Select-Object -First 1 -ExpandProperty Address)
            })
    }
    foreach ($ad in $Services) {
        if (-not $ad.Serial -or -not $Known.Contains($ad.Serial)) { continue }
        if ($phones | Where-Object { $_.Serial -eq $ad.Serial }) { continue }
        $phones.Add([pscustomobject]@{
                Serial  = $ad.Serial
                Name    = $Known[$ad.Serial].Name
                Model   = ''
                State   = 'wifi-available'
                Link    = 'Wi-Fi'
                Id      = ''
                Ids     = @($ad.Serial, $ad.Address, "$($ad.Instance)._adb-tls-connect._tcp")
                Address = $ad.Address
            })
    }
    $order = @($Known.Keys)
    @($phones | Sort-Object { $i = [array]::IndexOf($order, $_.Serial); if ($i -lt 0) { 99 } else { $i } }, Name)
}

# The phones right now. $SerialById keeps the serial of each ip:port asked before ("id|transport_id").
function Get-Phones([string]$Adb, $Known, [hashtable]$SerialById = @{}) {
    $r = Invoke-Adb $Adb @('devices', '-l') 6
    if (-not $r.Ok) { throw "adb devices falhou: $(($r.Err + $r.Out).Trim())" }
    $links = @(ConvertFrom-AdbDevices $r.Out)
    $services = @(ConvertFrom-AdbMdns (Invoke-Adb $Adb @('mdns', 'services') 3).Out)
    foreach ($link in $links) {
        if ($link.Serial) { continue }
        $ad = $services | Where-Object { $_.Address -eq $link.Id -and $_.Serial } | Select-Object -First 1
        if ($ad) { $link.Serial = $ad.Serial; continue }
        $key = "$($link.Id)|$($link.TransportId)"
        if ($SerialById.ContainsKey($key)) { $link.Serial = $SerialById[$key]; continue }
        if ($link.State -ne 'device') { continue }
        $g = Invoke-Adb $Adb @('-s', $link.Id, 'shell', 'getprop ro.serialno') 4
        $serial = $g.Out.Trim()
        if ($g.Ok -and $serial -match '^\w+$') { $SerialById[$key] = $serial; $link.Serial = $serial }
    }
    Group-Phones $links $services $Known
}

# --- scrcpy windows: which phone each one shows.

# Splits a Windows command line the way scrcpy reads it: spaces end a word unless quoted; quotes go away.
function Split-CommandLine([string]$CommandLine) {
    $words = New-Object System.Collections.Generic.List[string]
    $word = New-Object System.Text.StringBuilder
    $started = $false
    $quoted = $false
    foreach ($ch in ([string]$CommandLine).ToCharArray()) {
        if ($ch -eq [char]'"') { $quoted = -not $quoted; $started = $true }
        elseif (-not $quoted -and ($ch -eq [char]' ' -or $ch -eq [char]"`t")) {
            if ($started) { $words.Add($word.ToString()) }
            [void]$word.Clear()
            $started = $false
        } else { [void]$word.Append($ch); $started = $true }
    }
    if ($started) { $words.Add($word.ToString()) }
    , $words.ToArray()
}

# The adb ids (--serial, -s, --tcpip) and the --window-title of a scrcpy command line.
function Get-ScrcpyTargets([string]$CommandLine) {
    $w = Split-CommandLine $CommandLine
    $ids = New-Object System.Collections.Generic.List[string]
    $title = ''
    for ($i = 1; $i -lt $w.Count; $i++) {
        $a = $w[$i]
        if ($a -match '^--(?:serial|tcpip)=(.+)$') { $ids.Add($Matches[1]) }
        elseif ($a -ceq '--serial' -or $a -ceq '-s' -or $a -ceq '--tcpip') { $i++; if ($i -lt $w.Count) { $ids.Add($w[$i]) } }
        elseif ($a -cmatch '^-s([^-].*)$') { $ids.Add($Matches[1]) }
        elseif ($a -match '^--window-title=(.*)$') { $title = $Matches[1] }
        elseif ($a -ceq '--window-title') { $i++; if ($i -lt $w.Count) { $title = $w[$i] } }
    }
    [pscustomobject]@{ Ids = @($ids | Where-Object { $_ }); Title = $title }
}

function ConvertTo-PlainName([string]$Text) { $Text.ToLowerInvariant() -replace '[^a-z0-9]', '' }

# A scrcpy with no window or no screen in it shows nothing of the phone: a recording (--no-window), audio only
# or OTG. Same list as showsScreen in server/lib/mirror.mjs: change both. Case matters: -n is --no-control.
function Test-NoScreenScrcpy([string]$CommandLine) {
    $noScreen = '-N', '--no-window', '--no-playback', '--no-display', '--no-video-playback', '--no-video', '--otg'
    foreach ($word in (Split-CommandLine $CommandLine)) { if ($noScreen -ccontains $word) { return $true } }
    $false
}

# The serial a scrcpy window shows, or $null. $IdToSerial maps the adb ids of the last read to serials; a
# window with no known id counts by its title, the phone's name in config.json, as the server titles it.
function Resolve-WindowSerial([string]$CommandLine, [hashtable]$IdToSerial = @{}, $Known) {
    if (Test-NoScreenScrcpy $CommandLine) { return $null }
    $targets = Get-ScrcpyTargets $CommandLine
    foreach ($id in $targets.Ids) {
        if ($IdToSerial.ContainsKey($id)) { return $IdToSerial[$id] }
        $serial = Get-SerialFromId $id
        if ($serial) { return $serial }
    }
    if ($targets.Title -and $null -ne $Known) {
        $t = ConvertTo-PlainName $targets.Title
        foreach ($serial in $Known.Keys) {
            if ((ConvertTo-PlainName $Known[$serial].Name) -eq $t) { return $serial }
        }
    }
    $null
}

# --- Opening a window: `node server.mjs mirror <serial>`.

# Where the server's mirror writes scrcpy's output for a phone (scrcpyLogFile in server/lib/state.mjs).
function Get-MirrorLogPath([string]$Serial, [string]$HomeDir) {
    Join-Path $HomeDir ('logs\scrcpy-{0}.log' -f ($Serial -replace '[^\w.-]', '_'))
}

function Get-ScrcpyLogError([string]$File) {
    $lines = @(Get-Content -LiteralPath $File -ErrorAction SilentlyContinue | Where-Object { $_.Trim() })
    $line = $lines | Where-Object { $_ -match '^(ERROR|FATAL)' } | Select-Object -Last 1
    if (-not $line) { $line = $lines | Select-Object -Last 1 }
    if (-not $line) { return 'o scrcpy fechou sem dizer por quê' }
    ($line -replace '^(ERROR|FATAL):\s*', '').Trim()
}

# The JSON line of `node server.mjs mirror`: { status, pid, title, serial, id }, or { status: 'erro', error }.
function ConvertFrom-MirrorOutput([string]$Text) {
    $line = @($Text -split "`r?`n" | Where-Object { $_.Trim().StartsWith('{') }) | Select-Object -Last 1
    if (-not $line) { return $null }
    try { $line | ConvertFrom-Json } catch { $null }
}

# What to tell the user when mirror shows no window. The server's error texts are written for agents: the tag
# and the "Avise ..." line for the agent go.
function Get-MirrorError($Result, [string]$Serial, [string]$HomeDir) {
    $status = [string]$Result.status
    $text = [string]$Result.error
    if ($status -eq 'erro') {
        if ($text -match '^\[sem-celular\].* está "([^"]+)" no adb') { return "o adb vê o celular como ""$($Matches[1])"": reconecte o cabo ou ligue de novo a Depuração sem fio" }
        if ($text -match '^\[sem-celular\]') { return 'o celular não está no adb, nem pelo cabo nem pelo Wi-Fi' }
        if ($text -match '^\[nao-autorizado\]') { return 'toque em "Permitir" no aviso de depuração do celular' }
        return (($text -replace '^\[[\w-]+\]\s*', '') -replace '\s*Avise [^.]*\.', '').Trim()
    }
    if ($status -eq 'sem-scrcpy') { return 'o borges-android não achou o scrcpy.exe' }
    if ($status -eq 'outra-chamada-abrindo') { return 'outra sessão está abrindo a janela desse celular agora; tente de novo em alguns segundos' }
    if ($status -eq 'nao-abriu') { return 'o scrcpy não abriu: ' + (Get-ScrcpyLogError (Get-MirrorLogPath $Serial $HomeDir)) }
    "o borges-android respondeu ""$status"""
}

# Asks the server for a phone's window: `node server.mjs mirror <serial>` connects the phone over Wi-Fi when
# needed, then finds the scrcpy window that shows it or opens one. BORGES_ANDROID_HOME goes along, so the
# server reads the same config.json and state\ as the tray.
function Invoke-Mirror([string]$Serial, [string]$Node, [string]$Server, [string]$HomeDir, [int]$Seconds = 60) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $Node
    $info.Arguments = '"{0}" mirror "{1}"' -f $Server, $Serial
    $info.WorkingDirectory = Split-Path $Server
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
    $info.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
    $info.EnvironmentVariables['BORGES_ANDROID_HOME'] = $HomeDir
    $process = [System.Diagnostics.Process]::Start($info)
    try {
        $out = $process.StandardOutput.ReadToEndAsync()
        $err = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($Seconds * 1000)) {
            try { $process.Kill() } catch { }
            return [pscustomobject]@{ status = 'erro'; error = "o borges-android não respondeu em $Seconds s" }
        }
        $text = if ($out.Wait(2000)) { $out.Result } else { '' }
        $errText = if ($err.Wait(500)) { $err.Result } else { '' }
        $errLines = @($errText -split "`r?`n" | Where-Object { $_.Trim() })
        foreach ($line in $errLines) { Write-TrayLog "mirror ${Serial}: $line" }
        $result = ConvertFrom-MirrorOutput $text
        if ($result) { return $result }
        [pscustomobject]@{ status = 'erro'; error = "o borges-android saiu com $($process.ExitCode) sem resposta: $($errLines | Select-Object -Last 1)" }
    } finally {
        $process.Dispose()
    }
}

function New-OpenResult([hashtable]$Base, [hashtable]$Fields) {
    $r = [ordered]@{ Ok = $false; Serial = $Base.Serial; Name = $Base.Name; Pid = 0; Window = [IntPtr]::Zero; AlreadyOpen = $false; Error = '' }
    foreach ($k in $Fields.Keys) { $r[$k] = $Fields[$k] }
    [pscustomobject]$r
}

# Shows a phone's screen: mirror finds its window, or opens one where the tray (state\tray.json) or an agent
# last saw it. Runs in the tray's background job, one phone at a time.
function Open-PhoneScreen([string]$Serial, [string]$Name, [string]$Node, [string]$Server, [string]$HomeDir) {
    $base = @{ Serial = $Serial; Name = $(if ($Name) { $Name } else { $Serial }) }
    if (-not (Test-PathSafe $Node)) { return New-OpenResult $base @{ Error = 'não achei o node.exe; instale o Node.js e rode o instalador do borges-android de novo' } }
    if (-not (Test-PathSafe $Server)) { return New-OpenResult $base @{ Error = "não achei o servidor do borges-android em $Server" } }
    $m = Invoke-Mirror $Serial $Node $Server $HomeDir
    Write-TrayLog "$($base.Name), mirror: $(ConvertTo-Json -InputObject $m -Compress)"
    if (@('aberta', 'abriu') -notcontains [string]$m.status -or -not $m.pid) {
        return New-OpenResult $base @{ Error = (Get-MirrorError $m $Serial $HomeDir) }
    }
    $scrcpyPid = [int]$m.pid
    $window = [IntPtr]::Zero
    $deadline = (Get-Date).AddSeconds($(if ($m.status -eq 'abriu') { 20 } else { 3 }))
    while ((Get-Date) -lt $deadline) {
        $window = [BorgesAndroid.Tray.Win]::MainWindow($scrcpyPid)
        if ($window -ne [IntPtr]::Zero) { break }
        if (-not (Get-Process -Id $scrcpyPid -ErrorAction SilentlyContinue)) {
            return New-OpenResult $base @{ Error = 'o scrcpy fechou: ' + (Get-ScrcpyLogError (Get-MirrorLogPath $Serial $HomeDir)) }
        }
        Start-Sleep -Milliseconds 250
    }
    if ($window -eq [IntPtr]::Zero) {
        $line = [string](Get-CimInstance Win32_Process -Filter "ProcessId=$scrcpyPid" -ErrorAction SilentlyContinue).CommandLine
        if (Test-NoScreenScrcpy $line) {
            return New-OpenResult $base @{ Error = "o borges-android tomou por janela um scrcpy que não mostra a tela, como uma gravação (pid $scrcpyPid). Tente de novo quando ele terminar." }
        }
        return New-OpenResult $base @{ Ok = $true; Pid = $scrcpyPid; Error = 'a janela ainda não apareceu' }
    }
    New-OpenResult $base @{ Ok = $true; Pid = $scrcpyPid; Window = $window; AlreadyOpen = ($m.status -eq 'aberta') }
}

# --- The menu, as data: tray.ps1 turns each entry into a menu item.

function Limit-Text([string]$Text, [int]$Max) {
    if ($Text.Length -le $Max) { return $Text }
    $Text.Substring(0, $Max - 1) + [char]0x2026
}

function Test-Openable($Phone) {
    $Phone.State -eq 'device' -or ($Phone.Address -and $Phone.State -ne 'unauthorized')
}

function Get-PhoneLabel($Phone, [bool]$Opening = $false) {
    if ($Opening) { return "$($Phone.Name): abrindo" + [char]0x2026 }
    switch ($Phone.State) {
        'device' { return "$($Phone.Name) ($($Phone.Link))" }
        'wifi-available' { return "$($Phone.Name) (Wi-Fi, reconectar)" }
        'unauthorized' { return "$($Phone.Name): toque em Permitir no celular" }
    }
    if ($Phone.Address) { return "$($Phone.Name) ($($Phone.State), reconectar)" }
    "$($Phone.Name) ($($Phone.State))"
}

# Text '-' is a separator. Action: '' (a disabled line), 'phone' (Tag = serial), 'all', 'autostart' or 'quit'.
function New-MenuEntry([string]$Text, [string]$Action = '', [bool]$Enabled = $true, [bool]$Checked = $false, [string]$Tag = '') {
    [pscustomobject]@{ Text = $Text; Action = $Action; Enabled = $Enabled; Checked = $Checked; Tag = $Tag }
}

# One item per phone (checked: its window is open), "Abrir todos", "Iniciar com o Windows" and "Sair".
function Get-MenuPlan($Phones, [string[]]$OpenSerials = @(), [string[]]$Opening = @(), [string]$AdbError = '', [string]$ConfigError = '', [bool]$AutoStart = $false) {
    $Phones = @($Phones | Where-Object { $_ })
    New-MenuEntry 'Telas dos celulares' '' $false
    New-MenuEntry '-'
    if ($ConfigError) { New-MenuEntry 'config.json com erro; veja logs\tray.log' '' $false }
    if ($AdbError) { New-MenuEntry ('adb: ' + (Limit-Text $AdbError 80)) '' $false }
    $openable = 0
    foreach ($phone in $Phones) {
        $busy = $Opening -contains $phone.Serial
        $enabled = (Test-Openable $phone) -and -not $busy
        if ($enabled) { $openable++ }
        New-MenuEntry (Get-PhoneLabel $phone $busy) 'phone' $enabled ($OpenSerials -contains $phone.Serial) $phone.Serial
    }
    if (-not $Phones.Count -and -not $AdbError) { New-MenuEntry 'Nenhum celular no adb (cabo USB ou Depuração sem fio)' '' $false }
    New-MenuEntry '-'
    New-MenuEntry 'Abrir todos' 'all' ($openable -gt 0)
    New-MenuEntry '-'
    New-MenuEntry 'Iniciar com o Windows' 'autostart' $true $AutoStart
    New-MenuEntry 'Sair' 'quit'
}

# --- state\tray.json

# The server reads placements ({ X, Y, W, H, At } per serial: the window's client area in physical pixels and
# when the tray saw it there, in ms since 1970) in trayPlace(), server/lib/mirror.mjs, to reopen a window where
# it was last: keep this format and path, or change both. shortcutPending: install-tray.ps1 ran inside the
# Claude app and left the Start-menu shortcut for the tray to make.
function Read-TrayState([string]$Path) {
    $state = @{ Placements = @{}; ShortcutPending = $false; Error = '' }
    if (-not (Test-PathSafe $Path)) { return $state }
    try {
        $saved = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($Path)) -ErrorAction Stop
    } catch {
        $state.Error = $_.Exception.Message
        return $state
    }
    if ($saved -isnot [System.Management.Automation.PSCustomObject]) { return $state }
    if ($saved.placements -is [System.Management.Automation.PSCustomObject]) {
        foreach ($p in $saved.placements.PSObject.Properties) {
            $v = $p.Value
            try {
                $state.Placements[$p.Name] = @{ X = [int]$v.X; Y = [int]$v.Y; W = [int]$v.W; H = [int]$v.H; At = [long]$v.At }
            } catch {
                # a broken entry is dropped; the tray writes it again when it sees the window
            }
        }
    }
    $state.ShortcutPending = $saved.shortcutPending -eq $true
    $state
}

# Written whole through a temp file, so a reader never gets half of it.
function Save-TrayState([string]$Path, [hashtable]$Placements, [bool]$ShortcutPending = $false) {
    $data = [ordered]@{ placements = $Placements }
    if ($ShortcutPending) { $data['shortcutPending'] = $true }
    $temp = "$Path.tmp"
    [IO.File]::WriteAllText($temp, (ConvertTo-Json -InputObject $data -Depth 4), [Text.UTF8Encoding]::new($false))
    # [NullString]::Value, not $null: PowerShell passes $null to a string argument as "", an invalid backup path.
    if (Test-Path -LiteralPath $Path) { [IO.File]::Replace($temp, $Path, [NullString]::Value) } else { [IO.File]::Move($temp, $Path) }
}

# --- Start at logon: a Task Scheduler task, which runs the tray outside the Claude app's package.

# A path in quotes for a command line. A trailing backslash is doubled: \" would be read as a quote.
function Format-Arg([string]$Text) { '"' + ($Text -replace '(\\+)$', '$1$1') + '"' }

# conhost --headless runs PowerShell in a console with no window: nothing flashes at logon, and the
# ScheduledTasks cmdlets, which need a console, still have one.
function Get-TrayCommand([string]$TrayScript, [string]$HomeDir, [string]$Node) {
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '--headless {0} -NoProfile -ExecutionPolicy Bypass -STA -File {1} -HomeDir {2}' -f (Format-Arg $powershell), (Format-Arg $TrayScript), (Format-Arg $HomeDir)
    if ($Node) { $arguments += ' -Node ' + (Format-Arg $Node) }
    [pscustomobject]@{
        Program          = Join-Path $env:SystemRoot 'System32\conhost.exe'
        Arguments        = $arguments
        WorkingDirectory = Split-Path $TrayScript
    }
}

function Register-TrayTask([string]$TrayScript, [string]$HomeDir, [string]$Node) {
    $command = Get-TrayCommand $TrayScript $HomeDir $Node
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute $command.Program -Argument $command.Arguments -WorkingDirectory $command.WorkingDirectory
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $trigger.Delay = 'PT10S'
    # No time limit (the default stops a task after 72 h) and normal priority, which scrcpy inherits.
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 5
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $BorgesTray.TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force `
        -Description "Ícone do borges-android na bandeja: abre a tela de cada celular numa janela do scrcpy. Pasta: $HomeDir" | Out-Null
}

function Unregister-TrayTask {
    if (Get-ScheduledTask -TaskName $BorgesTray.TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $BorgesTray.TaskName -Confirm:$false
    }
}

# The tray reads and changes its task through the Task Scheduler's COM API: the ScheduledTasks cmdlets need a
# console, and the tray loses its own if its conhost goes away (Stop-ScheduledTask does that).
function Get-TrayTaskCom {
    $service = New-Object -ComObject Schedule.Service
    $service.Connect()
    $folder = $service.GetFolder('\')
    $task = try { $folder.GetTask($BorgesTray.TaskName) } catch { $null }
    [pscustomobject]@{ Folder = $folder; Task = $task }
}

function Test-AutoStart {
    try {
        $task = (Get-TrayTaskCom).Task
        if (-not $task -or -not $task.Enabled) { return $false }
        foreach ($trigger in $task.Definition.Triggers) { if ($trigger.Enabled) { return $true } }
    } catch { }
    $false
}

# Turns the logon trigger on or off. The task stays, so a running tray is not stopped with it.
function Set-AutoStart([bool]$On, [string]$TrayScript, [string]$HomeDir, [string]$Node) {
    $com = Get-TrayTaskCom
    if (-not $com.Task) {
        if ($On) { Register-TrayTask $TrayScript $HomeDir $Node }
        return
    }
    $definition = $com.Task.Definition
    foreach ($trigger in $definition.Triggers) { $trigger.Enabled = $On }
    # 4 = TASK_UPDATE; 3 = TASK_LOGON_INTERACTIVE_TOKEN, the same user with no password.
    [void]$com.Folder.RegisterTaskDefinition($com.Task.Name, $definition, 4, $null, $null, 3)
}

# A process started from the Claude app (a session's command) writes AppData into the app's package folder,
# which Explorer and the Start menu never see. The logon task and Explorer start the tray outside it.
function Test-StartedByClaudeApp {
    $id = $PID
    for ($i = 0; $i -lt 12 -and $id; $i++) {
        $process = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if (-not $process) { return $false }
        if ($process.Name -ieq 'claude.exe') { return $true }
        $id = $process.ParentProcessId
    }
    $false
}

function Get-StartMenuShortcutPath { Join-Path ([Environment]::GetFolderPath('Programs')) $BorgesTray.ShortcutName }

function New-StartMenuShortcut([string]$TrayScript, [string]$HomeDir, [string]$Node, [string]$IconPath) {
    $command = Get-TrayCommand $TrayScript $HomeDir $Node
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Get-StartMenuShortcutPath))
    $link.TargetPath = $command.Program
    $link.Arguments = $command.Arguments
    $link.WorkingDirectory = $command.WorkingDirectory
    $link.IconLocation = "$IconPath,0"
    $link.Description = 'Ícone na bandeja que mostra a tela dos celulares no PC (borges-android)'
    $link.Save()
}

# This tray's processes: powershell.exe with -File on a tray.ps1 inside a folder named tray (app\tray when
# installed, tray\ in the repository). Any other script, whatever it is called, never matches.
function Test-TrayCommandLine([string]$CommandLine) {
    $CommandLine -match '(?i)(?:^|\s)-File\s+(?:"[^"]*\\tray\\tray\.ps1"|[^"\s]*\\tray\\tray\.ps1(?=\s|$))'
}

function Get-TrayProcesses {
    @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ProcessId -ne $PID -and (Test-TrayCommandLine ([string]$_.CommandLine)) })
}

# --- The icon: a phone with a green screen, drawn here so nothing outside this folder is needed.

function New-RoundedRect([double]$X, [double]$Y, [double]$Width, [double]$Height, [double]$Radius) {
    $d = [float]([Math]::Min($Radius * 2, [Math]::Min($Width, $Height)))
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc([float]$X, [float]$Y, $d, $d, 180, 90)
    $path.AddArc([float]($X + $Width - $d), [float]$Y, $d, $d, 270, 90)
    $path.AddArc([float]($X + $Width - $d), [float]($Y + $Height - $d), $d, $d, 0, 90)
    $path.AddArc([float]$X, [float]($Y + $Height - $d), $d, $d, 90, 90)
    $path.CloseFigure()
    $path
}

function New-PhoneBitmap([int]$Size) {
    $s = $Size
    $bitmap = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)
        $light = [System.Drawing.Color]::FromArgb(255, 207, 216, 220)
        $w = [Math]::Round($s * 0.66)
        $x = [Math]::Floor(($s - $w) / 2)
        $edge = [Math]::Max(1.0, $s / 16.0)
        $body = New-RoundedRect ($x + $edge / 2) ($edge / 2) ($w - $edge) ($s - $edge) ([Math]::Max(2.0, $s * 0.16))
        $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 38, 50, 56))), $body)
        $g.DrawPath((New-Object System.Drawing.Pen $light, $edge), $body)
        $side = [Math]::Max(1.0, $s * 0.09) + $edge
        $top = [Math]::Max(2.0, $s * 0.12) + $edge
        $bottom = [Math]::Max(2.0, $s * 0.16) + $edge
        $screen = New-RoundedRect ($x + $side) $top ($w - 2 * $side) ($s - $top - $bottom) ([Math]::Max(1.0, $s * 0.05))
        $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 61, 220, 132))), $screen)
        if ($s -ge 32) {
            $barWidth = $w * 0.3
            $barY = $s - $bottom / 2 - $edge / 2
            $pen = New-Object System.Drawing.Pen $light, ([Math]::Max(1.0, $s / 32.0))
            $g.DrawLine($pen, [float]($x + ($w - $barWidth) / 2), [float]$barY, [float]($x + ($w + $barWidth) / 2), [float]$barY)
        }
    } finally {
        $g.Dispose()
    }
    $bitmap
}

# An .ico with several sizes: 32-bit DIBs up to 64 px (what System.Drawing.Icon reads), PNG for 256.
function Save-PhoneIcon([string]$Path) {
    $sizes = 16, 20, 24, 32, 40, 48, 64, 256
    $images = foreach ($size in $sizes) {
        $bitmap = New-PhoneBitmap $size
        try {
            $stream = New-Object System.IO.MemoryStream
            if ($size -eq 256) {
                $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
            } else {
                $writer = New-Object System.IO.BinaryWriter $stream
                $writer.Write([int]40); $writer.Write([int]$size); $writer.Write([int]($size * 2)); $writer.Write([int16]1); $writer.Write([int16]32)
                foreach ($n in 1..6) { $writer.Write([int]0) }
                $rect = New-Object System.Drawing.Rectangle 0, 0, $size, $size
                $bits = $bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
                try {
                    $row = New-Object byte[] ($size * 4)
                    for ($y = $size - 1; $y -ge 0; $y--) {
                        [System.Runtime.InteropServices.Marshal]::Copy([IntPtr]($bits.Scan0.ToInt64() + $y * $bits.Stride), $row, 0, $size * 4)
                        $writer.Write($row)
                    }
                } finally {
                    $bitmap.UnlockBits($bits)
                }
                $writer.Write((New-Object byte[] ([int]([Math]::Ceiling($size / 32.0) * 4 * $size))))
                $writer.Flush()
            }
            , $stream.ToArray()
        } finally {
            $bitmap.Dispose()
        }
    }
    $file = New-Object System.IO.MemoryStream
    $writer = New-Object System.IO.BinaryWriter $file
    $writer.Write([int16]0); $writer.Write([int16]1); $writer.Write([int16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $side = if ($sizes[$i] -ge 256) { 0 } else { $sizes[$i] }
        $writer.Write([byte]$side); $writer.Write([byte]$side); $writer.Write([byte]0); $writer.Write([byte]0)
        $writer.Write([int16]1); $writer.Write([int16]32); $writer.Write([int]$images[$i].Length); $writer.Write([int]$offset)
        $offset += $images[$i].Length
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image) }
    $writer.Flush()
    [IO.File]::WriteAllBytes($Path, $file.ToArray())
}
