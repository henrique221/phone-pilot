# Shared helpers for the installer: messages, questions, files and the node helpers.
# Dot-sourced by install.ps1 and the other installer scripts. Windows PowerShell 5.1 compatible.

$script:Unattended = $false
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Write-Title([string]$Text) {
    Write-Host ''
    Write-Host $Text -ForegroundColor Cyan
}

function Write-Step([int]$Number, [int]$Total, [string]$Text) {
    Write-Host ''
    Write-Host ('[{0}/{1}] {2}' -f $Number, $Total, $Text) -ForegroundColor Cyan
}

function Write-Ok([string]$Text) { Write-Host "  ok  $Text" -ForegroundColor Green }
function Write-Info([string]$Text) { Write-Host "      $Text" }
function Write-Attention([string]$Text) { Write-Host "  !   $Text" -ForegroundColor Yellow }
function Write-Problem([string]$Text) { Write-Host "  x   $Text" -ForegroundColor Red }

# A yes/no question. Unattended (-Yes), the default answer is taken without asking.
function Read-YesNo([string]$Question, [bool]$Default = $true) {
    if ($script:Unattended) { return $Default }
    $hint = if ($Default) { '[S/n]' } else { '[s/N]' }
    while ($true) {
        $answer = (Read-Host "  $Question $hint").Trim().ToLowerInvariant()
        if (-not $answer) { return $Default }
        if (@('s', 'sim', 'y', 'yes') -contains $answer) { return $true }
        if (@('n', 'nao', 'não', 'no') -contains $answer) { return $false }
        Write-Info 'Responda s ou n.'
    }
}

function Read-Answer([string]$Question, [string]$Default = '') {
    if ($script:Unattended) { return $Default }
    $hint = if ($Default) { " [$Default]" } else { '' }
    $answer = (Read-Host "  $Question$hint").Trim()
    if ($answer) { return $answer }
    return $Default
}

function Wait-Enter([string]$Text) {
    if ($script:Unattended) { return }
    [void](Read-Host "  $Text Depois tecle Enter")
}

function Write-Utf8File([string]$Path, [string]$Text, [switch]$Bom) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $encoding = if ($Bom) { New-Object System.Text.UTF8Encoding $true } else { $script:Utf8NoBom }
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

function New-Folder([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Force -Path $Path | Out-Null }
    return $Path
}

# The installation folder: -InstallDir, then BORGES_ANDROID_HOME, then %USERPROFILE%\.borges-android.
# Not AppData: a program the Claude desktop app starts writes AppData into a virtual folder.
function Resolve-InstallDir([string]$Wanted) {
    if ($Wanted) { return [System.IO.Path]::GetFullPath($Wanted) }
    if ($env:BORGES_ANDROID_HOME) { return [System.IO.Path]::GetFullPath($env:BORGES_ANDROID_HOME) }
    return Join-Path $env:USERPROFILE '.borges-android'
}

# Runs a program and keeps stdout and stderr apart. ErrorActionPreference is Continue here because
# Windows PowerShell 5.1 turns each stderr line of a native program into an error record, which would
# stop the installer under Stop. Native output is read as UTF-8 (install.ps1 sets the console encoding).
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $stdout = New-Object System.Collections.Generic.List[string]
    $stderr = New-Object System.Collections.Generic.List[string]
    & $Exe @Arguments 2>&1 | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $stderr.Add($_.ToString()) } else { $stdout.Add([string]$_) }
    }
    return @{ Code = $LASTEXITCODE; Out = ($stdout -join "`n").Trim(); Err = ($stderr -join "`n").Trim() }
}

# Runs a node script and returns its stdout; throws with its stderr on a non-zero exit.
function Invoke-Node([string]$Node, [string]$Script, [string[]]$Arguments) {
    $r = Invoke-Native $Node (@($Script) + $Arguments)
    if ($r.Code -ne 0) {
        $why = if ($r.Err) { $r.Err } else { $r.Out }
        throw "node $(Split-Path -Leaf $Script) $($Arguments -join ' '): $why"
    }
    return $r.Out
}

# Windows PowerShell 5.1 drops empty arguments and breaks quotes inside one when it calls a program.
function ConvertTo-PlainArg([string]$Text) {
    return ($Text -replace '"', "'").Trim()
}

function Invoke-NodeJson([string]$Node, [string]$Script, [string[]]$Arguments) {
    $text = Invoke-Node $Node $Script $Arguments
    try { return ($text | ConvertFrom-Json) } catch { }
    # A progress line before the JSON: take the last line that is JSON by itself.
    $lines = @($text -split "`n" | Where-Object { $_.Trim() })
    for ($i = $lines.Count - 1; $i -ge 0; $i--) {
        $line = $lines[$i].Trim()
        if (-not ($line.StartsWith('{') -or $line.StartsWith('['))) { continue }
        try { return ($line | ConvertFrom-Json) } catch { }
    }
    throw "Saída sem JSON de $(Split-Path -Leaf $Script): $text"
}

# config.json edits go through installer\config-tool.mjs (see the note at its top).
function Invoke-Config([string[]]$Arguments) {
    Invoke-Node $script:Node $script:ConfigTool $Arguments
}

function Set-ConfigValue([string]$Key, [string]$Kind, [string]$Value) {
    [void](Invoke-Config @('set', $script:ConfigFile, $Key, "--$Kind", $Value))
}

function Get-ConfigValue([string]$Key) {
    $text = Invoke-Config @('get', $script:ConfigFile, $Key)
    if (-not $text) { return $null }
    return ($text | ConvertFrom-Json)
}

function Get-EffectiveConfig {
    return ((Invoke-Config @('show', $script:ConfigFile)) | ConvertFrom-Json)
}

# A number list ("1", "1,3") into numbers within 1..Max. "0" means none when AllowNone.
# Returns @{ Ok; Items } because a function that returns an empty array gives its caller $null.
function ConvertTo-Choice([string]$Answer, [int]$Max, [bool]$AllowNone = $false) {
    $text = $Answer.Trim()
    if ($AllowNone -and $text -match '^(0|nenhum|nenhuma)$') { return @{ Ok = $true; Items = @() } }
    if (-not $text) { return @{ Ok = $false; Items = @() } }
    $picked = @()
    foreach ($part in ($text -split '[,; ]+' | Where-Object { $_ })) {
        $n = 0
        if (-not [int]::TryParse($part, [ref]$n) -or $n -lt 1 -or $n -gt $Max) { return @{ Ok = $false; Items = @() } }
        if ($picked -notcontains $n) { $picked += $n }
    }
    return @{ Ok = $true; Items = $picked }
}

function Read-Choice([string]$Question, [int]$Max, [int[]]$Default, [bool]$AllowNone = $false) {
    $defaultText = if ($Default -and $Default.Count) { $Default -join ',' } elseif ($AllowNone) { '0' } else { '' }
    while ($true) {
        $choice = ConvertTo-Choice (Read-Answer $Question $defaultText) $Max $AllowNone
        if ($choice.Ok) { return $choice }
        if ($script:Unattended) { return @{ Ok = $true; Items = @($Default) } }
        $none = if ($AllowNone) { ', ou 0 para nenhum' } else { '' }
        Write-Info "Responda com números de 1 a $Max separados por vírgula$none."
    }
}

function Read-Number([string]$Question, [int]$Default, [int]$Min, [int]$Max) {
    while ($true) {
        $n = 0
        $answer = Read-Answer $Question ([string]$Default)
        if ([int]::TryParse($answer, [ref]$n) -and $n -ge $Min -and $n -le $Max) { return $n }
        Write-Info "Responda com um número de $Min a $Max."
    }
}

function Read-Time([string]$Question, [string]$Default) {
    while ($true) {
        $answer = Read-Answer $Question $Default
        if ($answer -match '^([01]?\d|2[0-3]):([0-5]\d)$') { return ('{0:00}:{1}' -f [int]$Matches[1], $Matches[2]) }
        Write-Info 'Responda no formato hh:mm, como 09:00.'
    }
}

function Clear-ConfigValue([string]$Key) {
    [void](Invoke-Config @('unset', $script:ConfigFile, $Key))
}
