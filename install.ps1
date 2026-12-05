<#
.SYNOPSIS
Instala o borges-android: deixa um agente do Claude Code ver e usar o seu celular Android pelo PC.

.DESCRIPTION
Sem parâmetros, faz perguntas e explica cada passo. O passo a passo completo está em docs\instalacao.md.
Rodar de novo atualiza os arquivos e mantém a sua configuração.

.EXAMPLE
.\install.cmd
.\install.cmd -AddPhone
.\install.cmd -Posting
.\install.cmd -Uninstall
#>
[CmdletBinding()]
param(
    [string]$InstallDir,
    [string]$Adb,
    [string]$Scrcpy,
    [string]$Ffmpeg,
    [string]$Cache,
    [switch]$Yes,
    [string]$PhoneSerial,
    [string]$PhoneName,
    [switch]$Wifi,
    [switch]$AddPhone,
    [string]$RemovePhone,
    [switch]$Posting,
    [switch]$Uninstall,
    [switch]$RemoveData,
    [switch]$NoTray,
    [switch]$NoDrag,
    [switch]$NoStart,
    [switch]$NoClaude,
    [ValidateSet('user', 'local', 'project')][string]$ClaudeScope = 'user',
    [string]$ClaudeProject,
    [string]$SkillDir,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$repoRoot = $PSScriptRoot
foreach ($part in 'common', 'tools', 'phones', 'claude', 'components', 'posting') {
    . (Join-Path $repoRoot "installer\$part.ps1")
}

$script:Unattended = [bool]$Yes
$script:HomeDir = Resolve-InstallDir $InstallDir
$script:AppDir = Join-Path $script:HomeDir 'app'
$script:ToolsDir = Join-Path $script:HomeDir 'tools'
$script:ConfigFile = Join-Path $script:HomeDir 'config.json'
$script:RecordFile = Join-Path $script:HomeDir 'state\install.json'
$script:ServerScript = Join-Path $script:AppDir 'server\server.mjs'
$script:ConfigTool = Join-Path $repoRoot 'installer\config-tool.mjs'
$script:ClaudeMcpTool = Join-Path $repoRoot 'installer\claude-mcp.mjs'
$script:Node = ''
$script:AdbExe = ''
$env:BORGES_ANDROID_HOME = $script:HomeDir
$env:BORGES_ANDROID_CONFIG = $script:ConfigFile

# What uninstall needs to undo: the Claude Code scope and the skill folder chosen at install time.
function Read-InstallRecord {
    if (-not (Test-Path -LiteralPath $script:RecordFile)) { return $null }
    try { return (Get-Content -LiteralPath $script:RecordFile -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

function Save-InstallRecord([hashtable]$Record) {
    $json = ($Record | ConvertTo-Json -Depth 4)
    Write-Utf8File $script:RecordFile ($json + "`n")
}

function Get-RepoVersion {
    $file = Join-Path $repoRoot 'VERSION'
    if (Test-Path -LiteralPath $file) { return (Get-Content -LiteralPath $file -Raw).Trim() }
    return ''
}

# The adb an installed copy uses, in the server's order: BORGES_ADB, config.json, tools\, PATH.
function Resolve-InstalledAdb {
    if ($env:BORGES_ADB -and (Test-Path -LiteralPath $env:BORGES_ADB)) { return $env:BORGES_ADB }
    $configured = Get-ConfigValue 'adb'
    if ($configured -and (Test-Path -LiteralPath $configured)) { return $configured }
    $copy = Join-Path $script:ToolsDir 'platform-tools\adb.exe'
    if (Test-Path -LiteralPath $copy) { return $copy }
    $onPath = Get-Command adb -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($onPath) { return $onPath.Source }
    throw 'Não achei o adb desta instalação. Rode o instalador completo de novo.'
}

function Assert-Installed {
    if (-not (Test-Path -LiteralPath $script:ServerScript) -or -not (Test-Path -LiteralPath $script:ConfigFile)) {
        throw "O borges-android não está instalado em $($script:HomeDir). Rode o instalador sem -AddPhone, -RemovePhone ou -Posting primeiro."
    }
    $script:Node = (Assert-Node).Path
    $script:AdbExe = Resolve-InstalledAdb
}

function Initialize-Folders {
    foreach ($sub in 'app', 'tools', 'state', 'logs', 'recipes', 'posts\queue', 'posts\done', 'posts\failed') {
        New-Folder (Join-Path $script:HomeDir $sub) | Out-Null
    }
}

function Install-Tools {
    if ($Adb) {
        $adbPath = Resolve-GivenExe $Adb 'adb'
        Write-Ok "adb: $adbPath"
    } else {
        $adbPath = Install-AndroidTool $script:PlatformTools $script:ToolsDir $Cache
    }
    $picked = Select-AdbAgainstRunning $adbPath
    $copy = Join-Path $script:ToolsDir 'platform-tools\adb.exe'
    if (Test-SamePath $picked $copy) { Clear-ConfigValue 'adb' } else { Set-ConfigValue 'adb' 'string' $picked }
    $script:AdbExe = $picked

    if ($Scrcpy) {
        $scrcpyPath = Resolve-GivenExe $Scrcpy 'scrcpy'
        Set-ConfigValue 'scrcpy' 'string' $scrcpyPath
        Write-Ok "scrcpy: $scrcpyPath"
    } else {
        [void](Install-AndroidTool $script:ScrcpyTool $script:ToolsDir $Cache)
        Clear-ConfigValue 'scrcpy'
    }

    $configured = Get-ConfigValue 'ffmpeg'
    if ($Ffmpeg) {
        $ffmpegPath = Resolve-GivenExe $Ffmpeg 'ffmpeg'
        Set-ConfigValue 'ffmpeg' 'string' $ffmpegPath
        Write-Ok "ffmpeg: $ffmpegPath"
    } elseif ($configured -and (Test-Path -LiteralPath $configured)) {
        Write-Ok "ffmpeg: $configured"
    } else {
        [void](Install-Ffmpeg)
    }
}

function Install-ClaudeParts([string]$SkillTarget) {
    if ($NoClaude) {
        Write-Info 'Pulado (-NoClaude). O servidor fica em app\server\server.mjs para você ligar à mão.'
        return @{ Mcp = $false; Skill = '' }
    }
    $mcp = Register-ClaudeMcp $ClaudeScope $ClaudeProject ([bool]$Force)
    Install-Skill (Join-Path $script:AppDir 'skill') $SkillTarget
    return @{ Mcp = $mcp; Skill = $SkillTarget }
}

# Runs `server.mjs doctor` (JSON described in server\README.md) and says what matters in a few lines.
function Show-Doctor {
    try {
        $raw = Invoke-Node $script:Node $script:ServerScript @('doctor')
        Write-Utf8File (Join-Path $script:HomeDir 'logs\doctor.json') ($raw + "`n")
        $d = $raw | ConvertFrom-Json
    } catch {
        Write-Problem "O servidor não respondeu: $($_.Exception.Message)"
        return $null
    }
    Write-Ok "O servidor $($d.server.version) respondeu, com o Node $($d.node.version)."
    foreach ($tool in 'adb', 'scrcpy', 'ffmpeg') {
        $t = $d.$tool
        if ($t.found) { Write-Ok "$tool $($t.version)" }
        elseif ($tool -eq 'ffmpeg') { Write-Info "ffmpeg: não instalado, então o zoom não funciona." }
        else { Write-Problem "${tool}: $($t.error)" }
    }
    if ($d.config.error) { Write-Problem $d.config.error }
    if ($d.phones.error) { Write-Attention $d.phones.error }
    else { Write-Info "Celulares: $($d.phones.configured) no config.json, $($d.phones.ready) pronto(s) no adb agora." }
    Write-Info 'O diagnóstico completo ficou em logs\doctor.json.'
    return $d
}

function Show-Summary([object[]]$Phones, [hashtable]$Claude) {
    $config = Get-EffectiveConfig
    Write-Title 'Pronto.'
    Write-Info "Pasta: $($script:HomeDir)"
    foreach ($p in @($config.phones)) {
        $mark = if ($p.default) { ', padrão' } else { '' }
        Write-Info "Celular: $($p.name) (serial $($p.serial)$mark)"
    }
    if (-not @($config.phones).Count) { Write-Info 'Nenhum celular configurado. Para configurar: install.cmd -AddPhone' }
    if ($Claude.Mcp) { Write-Info "Claude Code: servidor borges-android (escopo $ClaudeScope) e a skill em $($Claude.Skill)" }
    $nets = @($config.posting.networks.PSObject.Properties | Where-Object { $_.Value.enabled } | ForEach-Object { $_.Value.label })
    if ($config.posting.throughPhone -and $nets.Count) {
        $robot = if ($config.posting.scheduler.enabled) { 'ligado' } else { 'desligado' }
        Write-Info "Postagens: $($nets -join ', '). Aprovação antes de publicar: $(if ($config.posting.needsApproval) { 'sim' } else { 'não' }). Robô: $robot."
    }
    Write-Host ''
    Write-Info 'Para testar, abra o Claude Code (feche e abra de novo se já estava aberto) e peça:'
    Write-Info '  "Tire um print da tela do meu celular e me diga o que está aberto."'
    Write-Host ''
    Write-Info 'Mudar depois: install.cmd -AddPhone, install.cmd -Posting, ou edite config.json.'
    Write-Info 'Desinstalar: install.cmd -Uninstall'
}

function Invoke-FullInstall {
    $total = 8
    Write-Title "borges-android $(Get-RepoVersion): instalação em $($script:HomeDir)"
    if (-not $script:Unattended) {
        Write-Info 'O instalador explica cada passo antes de fazer. Enter aceita a resposta entre colchetes.'
    }

    Write-Step 1 $total 'Node'
    $script:Node = (Assert-Node).Path

    Write-Step 2 $total 'Arquivos do borges-android'
    Initialize-Folders
    [void](Stop-Components $script:HomeDir)
    $count = Copy-AppFiles $repoRoot $script:AppDir
    [void](Invoke-Config @('init', $script:ConfigFile))
    Write-Ok "$count arquivos em $($script:AppDir). Configuração em $($script:ConfigFile)."

    Write-Step 3 $total 'adb e scrcpy'
    Write-Info 'O adb conversa com o celular. O scrcpy mostra a tela do celular numa janela do PC.'
    Install-Tools

    Write-Step 4 $total 'Celular'
    $phones = @(Invoke-PhoneWizard $PhoneSerial $PhoneName ([bool]$Wifi))

    Write-Step 5 $total 'Claude Code'
    Write-Info 'O Claude Code abre o servidor do borges-android e lê a skill que ensina o agente a usar o celular.'
    $skillTarget = if ($SkillDir) { [System.IO.Path]::GetFullPath($SkillDir) } else { Get-DefaultSkillDir }
    $claude = Install-ClaudeParts $skillTarget

    Write-Step 6 $total 'Ícone na bandeja e fotos arrastadas'
    $tray = $false
    $drag = $false
    if ($NoTray) { Write-Info 'Ícone pulado (-NoTray).' }
    else {
        Write-Info 'O ícone perto do relógio abre a tela de cada celular numa janela.'
        $tray = Install-Tray $script:HomeDir $script:Node ([bool]$NoStart)
    }
    if ($NoDrag) { Write-Info 'Ajudante de arrastar pulado (-NoDrag).' }
    else {
        Write-Info 'Foto ou vídeo arrastado para a janela do celular aparece primeiro na galeria.'
        $drag = Install-Drag $script:HomeDir ([bool]$NoStart)
    }

    Write-Step 7 $total 'Postagens nas redes'
    Invoke-PostingWizard $script:Node

    Write-Step 8 $total 'Conferência'
    [void](Show-Doctor)
    Save-InstallRecord @{
        version = (Get-RepoVersion)
        installedAt = (Get-Date -Format 's')
        node = $script:Node
        claudeScope = $(if ($claude.Mcp) { $ClaudeScope } else { '' })
        claudeProject = $(if ($ClaudeScope -ne 'user' -and $claude.Mcp) { Get-ClaudeWorkDir $ClaudeScope $ClaudeProject } else { '' })
        skillDir = $claude.Skill
        tray = $tray
        drag = $drag
    }
    Show-Summary $phones $claude
}

function Invoke-AddPhone {
    Assert-Installed
    Write-Title 'Configurar um celular'
    [void](Invoke-PhoneWizard $PhoneSerial $PhoneName ([bool]$Wifi))
    Write-Info 'O servidor relê o config.json sozinho. O ícone da bandeja mostra o celular novo ao abrir o menu.'
}

function Invoke-RemovePhone {
    Assert-Installed
    $config = Get-EffectiveConfig
    $phone = @($config.phones | Where-Object { $_.serial -eq $RemovePhone -or $_.name -eq $RemovePhone }) | Select-Object -First 1
    if (-not $phone) { throw "Nenhum celular com o serial ou nome $RemovePhone no config.json." }
    [void](Invoke-Config @('remove-phone', $script:ConfigFile, '--serial', $phone.serial))
    if ($config.posting.phone -eq $phone.name) { Clear-ConfigValue 'posting.phone' }
    Write-Ok "$($phone.name) saiu do config.json."
}

function Invoke-PostingOnly {
    Assert-Installed
    Write-Title 'Postagens nas redes'
    Invoke-PostingWizard $script:Node
}

function Stop-OwnAdbServer {
    $copy = Join-Path $script:ToolsDir 'platform-tools\adb.exe'
    if (-not @(Get-ProcessPaths 'adb' | Where-Object { Test-SamePath $_ $copy }).Count) { return }
    Write-Info 'O adb desta instalação está rodando. Vou parar o servidor dele para apagar os arquivos.'
    [void](Invoke-Native $copy @('kill-server'))
    Start-Sleep -Seconds 1
}

function Invoke-Uninstall {
    Write-Title "Desinstalar o borges-android de $($script:HomeDir)"
    if (-not (Test-Path -LiteralPath $script:HomeDir)) { Write-Info 'Nada instalado aqui.'; return }
    if (-not $script:Unattended -and -not (Read-YesNo 'Desinstalar?' $false)) { return }
    $record = Read-InstallRecord
    $node = Get-NodeInfo
    $script:Node = if ($node) { $node.Path } elseif ($record -and $record.node) { $record.node } else { '' }

    Remove-PosterTask $script:HomeDir $script:Node
    if (Stop-Components $script:HomeDir) { Write-Ok 'Ícone, ajudante de arrastar e robô parados, e as tarefas deles saíram do Agendador.' }

    if ($script:Node) {
        $scope = if ($record -and $record.claudeScope) { $record.claudeScope } else { $ClaudeScope }
        $project = if ($record -and $record.claudeProject) { $record.claudeProject } else { $ClaudeProject }
        try { Unregister-ClaudeMcp $scope $project ([bool]$Force) } catch { Write-Attention "Claude Code: $($_.Exception.Message)" }
    }
    $skill = if ($SkillDir) { $SkillDir } elseif ($record -and $record.skillDir) { $record.skillDir } else { Get-DefaultSkillDir }
    Remove-Skill $skill

    Stop-OwnAdbServer
    $keep = @('config.json', 'recipes', 'posts')
    $stuck = @()
    foreach ($item in Get-ChildItem -LiteralPath $script:HomeDir -Force) {
        if (-not $RemoveData -and $keep -contains $item.Name) { continue }
        try { Remove-Item -LiteralPath $item.FullName -Recurse -Force } catch { $stuck += $item.Name }
    }
    if ($stuck.Count) {
        Write-Attention "Não deu para apagar $($stuck -join ', '): algum programa está usando. Feche as janelas dos celulares e rode -Uninstall de novo."
        return
    }
    if ($RemoveData) {
        Remove-Item -LiteralPath $script:HomeDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Ok 'Tudo apagado.'
    } else {
        Write-Ok "Desinstalado. Ficaram config.json, recipes e posts em $($script:HomeDir). Use -RemoveData para apagar também."
    }
}

$previousEncoding = $null
try {
    try {
        $previousEncoding = [Console]::OutputEncoding
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    } catch { $previousEncoding = $null }
    if ($Uninstall) { Invoke-Uninstall }
    elseif ($RemovePhone) { Invoke-RemovePhone }
    elseif ($AddPhone) { Invoke-AddPhone }
    elseif ($Posting) { Invoke-PostingOnly }
    else { Invoke-FullInstall }
    exit 0
} catch {
    Write-Problem $_.Exception.Message
    Write-Info 'Nada do que já foi feito se perde: corrija e rode o instalador de novo.'
    exit 1
} finally {
    if ($previousEncoding) { try { [Console]::OutputEncoding = $previousEncoding } catch { } }
}
