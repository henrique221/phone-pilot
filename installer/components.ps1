# Copies the app into <home>\app and installs or removes the tray icon, the drag helper and the posting robot's
# task. Dot-sourced after common.ps1. Each part has its own install script; this file only calls them.

$script:AppParts = @('server', 'poster', 'tray', 'drag', 'skill')
$script:SkipDirs = @('test', 'tests', 'bin', 'obj', 'node_modules')
$script:SkipFiles = @('tests.ps1', '.gitignore')

# The repo files that go into app\: tests, build output and logs stay behind.
function Get-AppFiles([string]$RepoRoot) {
    $root = $RepoRoot.TrimEnd('\')
    foreach ($part in $script:AppParts) {
        $dir = Join-Path $root $part
        if (-not (Test-Path -LiteralPath $dir)) { throw "Falta a pasta $part em $root." }
        foreach ($file in Get-ChildItem -LiteralPath $dir -Recurse -File) {
            $relative = $file.FullName.Substring($root.Length + 1)
            $segments = $relative -split '\\'
            $folders = if ($segments.Count -gt 1) { $segments[0..($segments.Count - 2)] } else { @() }
            if (@($folders | Where-Object { $script:SkipDirs -contains $_.ToLowerInvariant() }).Count) { continue }
            if ($script:SkipFiles -contains $file.Name.ToLowerInvariant()) { continue }
            if ($file.Name -match '\.(test\.mjs|log|tmp)$') { continue }
            [pscustomobject]@{ Source = $file.FullName; Relative = $relative }
        }
    }
}

# app\ is replaced as a whole, so a file removed from the repo does not linger. Stop-Components first:
# a running drag.exe locks its folder.
function Copy-AppFiles([string]$RepoRoot, [string]$AppDir) {
    if (Test-Path -LiteralPath $AppDir) { Remove-Item -LiteralPath $AppDir -Recurse -Force }
    $count = 0
    foreach ($item in Get-AppFiles $RepoRoot) {
        $dest = Join-Path $AppDir $item.Relative
        New-Folder (Split-Path -Parent $dest) | Out-Null
        Copy-Item -LiteralPath $item.Source -Destination $dest -Force
        $count++
    }
    $version = Join-Path $RepoRoot 'VERSION'
    if (Test-Path -LiteralPath $version) { Copy-Item -LiteralPath $version -Destination (Join-Path $AppDir 'VERSION') -Force }
    return $count
}

# Runs a component's install script. Returns $false when the script is not there (a first install has no app\
# yet). The script's own messages come out as strings: -Show prints them, otherwise they are dropped. Its
# Write-Host lines (the C# build's paths) are dropped too; errors and warnings still show.
function Invoke-PartScript([string]$Script, [hashtable]$Params, [switch]$Show) {
    if (-not (Test-Path -LiteralPath $Script)) { return $false }
    $lines = @(& $Script @Params 6>$null | Where-Object { $_ -is [string] -and $_ })
    if ($Show) { foreach ($line in $lines) { Write-Info $line } }
    return $true
}

# Stops the tray icon and the drag helper of this installation (never another one: their scripts match
# their own task, event and process names). Returns $false when one of them could not be stopped.
function Stop-Components([string]$HomeDir) {
    $app = Join-Path $HomeDir 'app'
    $ok = $true
    foreach ($part in @('tray\install-tray.ps1', 'drag\install-drag.ps1')) {
        try { [void](Invoke-PartScript (Join-Path $app $part) @{ HomeDir = $HomeDir; Remove = $true }) }
        catch { $ok = $false; Write-Attention "Ao parar $part`: $($_.Exception.Message)" }
    }
    return $ok
}

function Install-Tray([string]$HomeDir, [string]$Node, [bool]$NoStart) {
    $params = @{ HomeDir = $HomeDir; Node = $Node }
    if ($NoStart) { $params.NoStart = $true }
    try {
        if (-not (Invoke-PartScript (Join-Path $HomeDir 'app\tray\install-tray.ps1') $params)) { throw 'faltam os arquivos em app\tray.' }
        Write-Ok $(if ($NoStart) { 'Ícone registrado. Ele abre quando você entrar no Windows.' } else { 'Ícone aberto perto do relógio. Ele também abre quando você entra no Windows.' })
        return $true
    } catch {
        Write-Attention "O ícone da bandeja não foi instalado: $($_.Exception.Message)"
        return $false
    }
}

function Install-Drag([string]$HomeDir, [bool]$NoStart) {
    $params = @{ HomeDir = $HomeDir }
    if ($NoStart) { $params.NoStart = $true }
    try {
        if (-not (Invoke-PartScript (Join-Path $HomeDir 'app\drag\install-drag.ps1') $params)) { throw 'faltam os arquivos em app\drag.' }
        Write-Ok $(if ($NoStart) { 'Ajudante de arrastar registrado. Ele abre quando você entrar no Windows.' } else { 'Ajudante de arrastar aberto. Ele também abre quando você entra no Windows.' })
        return $true
    } catch {
        Write-Attention "O ajudante de arrastar fotos não foi instalado: $($_.Exception.Message)"
        return $false
    }
}

function Install-PosterTask([string]$HomeDir, [string]$Node) {
    try {
        if (-not (Invoke-PartScript (Join-Path $HomeDir 'app\poster\install-task.ps1') @{ HomeDir = $HomeDir; Node = $Node } -Show)) { throw 'falta app\poster\install-task.ps1.' }
        return $true
    } catch {
        Write-Attention "A tarefa do robô de postagens não foi criada: $($_.Exception.Message)"
        return $false
    }
}

function Remove-PosterTask([string]$HomeDir, [string]$Node) {
    try { [void](Invoke-PartScript (Join-Path $HomeDir 'app\poster\install-task.ps1') @{ HomeDir = $HomeDir; Node = $Node; Remove = $true }) }
    catch { Write-Attention "Ao remover a tarefa do robô: $($_.Exception.Message)" }
}
