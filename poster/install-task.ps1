# Creates, updates or removes the Task Scheduler task "borges-android postagens", which runs one round of the posting
# robot (node <home>\app\poster\poster.mjs run --home <home>) every posting.scheduler.everyMinutes minutes inside
# posting.scheduler.activeHours, as the current user, only while they are signed in, with no window.
#   install-task.ps1 [-HomeDir <dir>] [-Node <node.exe>]   create or update the task
#   install-task.ps1 [-HomeDir <dir>] -Remove               remove the task (queue, history and config stay)
# -HomeDir: the installation folder (default: BORGES_ANDROID_HOME, else %USERPROFILE%\.borges-android).
# -Node: the node.exe that runs the robot (default: the one on the PATH; Node 22 or newer).
# The times are read from config.json when the task is made: run this again after changing them.
param(
    [string]$HomeDir = '',
    [string]$Node = '',
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$TaskName = 'borges-android postagens'

if (-not $HomeDir) {
    $HomeDir = "$env:BORGES_ANDROID_HOME".Trim()
    if (-not $HomeDir) { $HomeDir = Join-Path $env:USERPROFILE '.borges-android' }
}
$HomeDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($HomeDir)

if ($Remove) {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        'Tarefa removida: o robô de postagens não roda mais sozinho. A fila e o histórico continuam em ' + (Join-Path $HomeDir 'posts') + '.'
    } else {
        'Não havia tarefa do robô de postagens.'
    }
    return
}

# One argument for a command line, read back unchanged by Windows programs (a path cannot hold a quote).
function Format-Arg([string]$Value) { '"' + ($Value -replace '(\\+)$', '$1$1') + '"' }

# The same rules as server\lib\config.mjs: a number at least $Min, else the default.
function Get-Number($Value, [double]$Default, [double]$Min) {
    $n = 0.0
    $ok = $null -ne $Value -and -not ($Value -is [bool]) -and
        [double]::TryParse([string]$Value, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$n)
    if ($ok -and $n -ge $Min) { return $n }
    return $Default
}

# Minutes after midnight of "hh:mm", or of the default when the value is not one.
function Get-Minutes($Value, [string]$Default) {
    $text = "$Value".Trim()
    if ($text -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { $text = $Default }
    $parts = $text.Split(':')
    return [int]$parts[0] * 60 + [int]$parts[1]
}

$Poster = Join-Path $HomeDir 'app\poster\poster.mjs'
if (-not (Test-Path -LiteralPath $Poster -PathType Leaf)) {
    throw "Falta $Poster. Rode o instalador (install.cmd), que copia o app para essa pasta."
}

if (-not $Node) {
    $found = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) { throw 'Não achei o node.exe. Instale o Node 22 ou mais novo, ou passe -Node <caminho do node.exe>.' }
    $Node = $found.Source
}
if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) { throw "Não achei o Node em $Node." }
$Node = (Resolve-Path -LiteralPath $Node).ProviderPath
$version = "$(& $Node -p 'process.versions.node')".Trim()
if ($LASTEXITCODE -ne 0 -or -not $version -or [int]($version.Split('.')[0]) -lt 22) {
    throw "O robô precisa do Node 22 ou mais novo. $Node é o $version."
}

# What config.json says now; the defaults are the robot's own.
$every = 10; $from = 9 * 60; $to = 22 * 60; $timeout = 720; $fallbacks = 0; $enabled = $false; $mode = 'rehearse'
$configFile = "$env:BORGES_ANDROID_CONFIG".Trim()
if (-not $configFile) { $configFile = Join-Path $HomeDir 'config.json' }
if (Test-Path -LiteralPath $configFile) {
    try {
        $config = [IO.File]::ReadAllText($configFile) | ConvertFrom-Json
        $s = $config.posting.scheduler
        $every = [int][math]::Ceiling((Get-Number $s.everyMinutes 10 1))
        $from = Get-Minutes $s.activeHours.from '09:00'
        $to = Get-Minutes $s.activeHours.to '22:00'
        $timeout = Get-Number $s.timeoutSeconds 720 60
        $fallbacks = @($config.posting.fallbackPhones | Where-Object { "$_".Trim() }).Count
        $enabled = $s.enabled -eq $true
        if ($s.mode -eq 'publish') { $mode = 'publish' }
    } catch {
        "Atenção: não deu para ler $configFile ($($_.Exception.Message)). Usei os horários padrão; o robô não posta com o config.json quebrado."
    }
}

# A daily start at the first active minute, repeated every $every minutes until the last one. From and to equal: all
# day. A window shorter than one interval gets one run a day.
$window = ($to - $from + 1440) % 1440
if ($window -eq 0) { $window = 1440 }
$start = [datetime]::Today.AddMinutes($from)
$trigger = New-ScheduledTaskTrigger -Daily -At $start
if ($window -gt $every) {
    $trigger.Repetition = (New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval (New-TimeSpan -Minutes $every) -RepetitionDuration (New-TimeSpan -Minutes $window)).Repetition
}

# Room for every phone to time out once, then some: the robot stops claude itself at timeoutSeconds.
$limit = New-TimeSpan -Minutes ([math]::Ceiling(($timeout * (1 + $fallbacks) + 600) / 60))
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments = '--headless {0} {1} run --home {2}' -f (Format-Arg $Node), (Format-Arg $Poster), (Format-Arg $HomeDir)
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\conhost.exe') -Argument $arguments -WorkingDirectory (Split-Path -Parent $Poster)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit $limit -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force `
    -Description "borges-android: publica pelo celular os posts da fila em $(Join-Path $HomeDir 'posts\queue'). Pasta: $HomeDir" | Out-Null

$at = '{0:hh\:mm}' -f [timespan]::FromMinutes($from)
$when = if ($window -le $every) { "uma vez por dia, às $at" } elseif ($window -eq 1440) { "a cada $every min, o dia todo" } else {
    'a cada {0} min, das {1} às {2:hh\:mm}' -f $every, $at, [timespan]::FromMinutes($to)
}
"Pronto: a tarefa '$TaskName' roda o robô $when, enquanto você estiver no Windows."
if (-not $enabled) {
    'O robô está desligado no config.json (posting.scheduler.enabled): a tarefa roda, mas não posta nada até você ligar.'
} elseif ($mode -eq 'rehearse') {
    'Modo ensaio: o robô faz tudo menos tocar no botão final. Para publicar de verdade, mude posting.scheduler.mode para "publish".'
}
'Mudou everyMinutes ou activeHours no config.json? Rode este script de novo para a tarefa seguir os horários novos.'
