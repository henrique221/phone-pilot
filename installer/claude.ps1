# Claude Code: the MCP server registration and the skill. Dot-sourced after common.ps1.

$script:McpName = 'borges-android'
$script:SkillMarker = '.borges-android-installer'

# claude.exe (native install) or claude.cmd (npm). Not the npm claude.ps1: calling a script drops the `--`
# that ends the `-e` list of `claude mcp add`, and the server path would be read as an environment variable.
function Get-ClaudeExe {
    $found = @(Get-Command claude -All -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandType -eq 'Application' -and $_.Source -match '\.(exe|cmd)$' })
    if ($found.Count) { return $found[0].Source }
    foreach ($guess in @((Join-Path $env:USERPROFILE '.local\bin\claude.exe'), (Join-Path $env:APPDATA 'npm\claude.cmd'))) {
        if (Test-Path -LiteralPath $guess) { return $guess }
    }
    return $null
}

function Get-DefaultSkillDir {
    $base = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
    return Join-Path $base 'skills\borges-android'
}

# The folder claude runs in: the project for the project and local scopes. Never a \\server path,
# where cmd.exe (behind claude.cmd) falls back to C:\Windows.
function Get-ClaudeWorkDir([string]$Scope, [string]$ProjectDir) {
    if ($Scope -eq 'user') { return $script:HomeDir }
    if (-not $ProjectDir) { $ProjectDir = (Get-Location).ProviderPath }
    if ($ProjectDir.StartsWith('\\')) { throw "O escopo $Scope precisa de uma pasta de projeto local; $ProjectDir é um caminho de rede. Use -ClaudeProject." }
    return $ProjectDir
}

function Invoke-Claude([string[]]$Arguments, [string]$WorkDir) {
    $claude = Get-ClaudeExe
    Push-Location -LiteralPath $WorkDir
    try { return Invoke-Native $claude $Arguments } finally { Pop-Location }
}

function Get-McpEntry([string]$Scope, [string]$WorkDir) {
    return Invoke-NodeJson $script:Node $script:ClaudeMcpTool @('get', '--name', $script:McpName, '--scope', $Scope, '--cwd', $WorkDir, '--home', $script:HomeDir)
}

function Get-McpAddCommand([string]$Scope) {
    $server = Join-Path $script:AppDir 'server\server.mjs'
    return @('mcp', 'add', $script:McpName, '-s', $Scope, '-e', "BORGES_ANDROID_HOME=$($script:HomeDir)", '--', $script:Node, $server)
}

# Registers this installation's server. Another installation's entry under the same name is replaced only
# after a yes (or with -Force); unattended, it is kept.
function Register-ClaudeMcp([string]$Scope, [string]$ProjectDir, [bool]$Force) {
    $command = Get-McpAddCommand $Scope
    if (-not (Get-ClaudeExe)) {
        Write-Attention 'O Claude Code (comando claude) não foi encontrado.'
        Write-Info 'Instale o Claude Code (npm install -g @anthropic-ai/claude-code) e rode o instalador de novo, ou rode depois:'
        Write-Info ('claude ' + (($command | ForEach-Object { if ($_ -match '\s') { "`"$_`"" } else { $_ } }) -join ' '))
        return $false
    }
    $workDir = Get-ClaudeWorkDir $Scope $ProjectDir
    $found = Get-McpEntry $Scope $workDir
    if ($found.exists) {
        if (-not $found.ours -and -not $Force) {
            Write-Attention "O Claude Code já tem um servidor chamado $($script:McpName) (escopo $Scope), de outra instalação:"
            Write-Info ("  " + $found.entry.command + ' ' + (@($found.entry.args) -join ' '))
            if (-not (Read-YesNo 'Trocar pelo desta instalação?' $false)) {
                Write-Info 'Mantido o que estava. Este borges-android fica instalado, mas o Claude Code continua usando o outro.'
                return $false
            }
        }
        $r = Invoke-Claude @('mcp', 'remove', $script:McpName, '-s', $Scope) $workDir
        if ($r.Code -ne 0) { throw "claude mcp remove falhou: $($r.Err) $($r.Out)" }
    }
    $r = Invoke-Claude $command $workDir
    if ($r.Code -ne 0) { throw "claude mcp add falhou: $($r.Err) $($r.Out)" }
    $check = Get-McpEntry $Scope $workDir
    if (-not $check.ours) { throw 'O claude mcp add terminou, mas o servidor não apareceu na configuração do Claude Code.' }
    Write-Ok "Servidor MCP $($script:McpName) registrado no Claude Code (escopo $Scope)."
    return $true
}

function Unregister-ClaudeMcp([string]$Scope, [string]$ProjectDir, [bool]$Force) {
    if (-not (Get-ClaudeExe)) { return }
    $workDir = Get-ClaudeWorkDir $Scope $ProjectDir
    $found = Get-McpEntry $Scope $workDir
    if (-not $found.exists) { return }
    if (-not $found.ours -and -not $Force) {
        Write-Info "O servidor $($script:McpName) do escopo $Scope é de outra instalação. Não mexi nele."
        return
    }
    $r = Invoke-Claude @('mcp', 'remove', $script:McpName, '-s', $Scope) $workDir
    if ($r.Code -eq 0) { Write-Ok "Servidor MCP removido do Claude Code (escopo $Scope)." }
    else { Write-Attention "claude mcp remove falhou: $($r.Err) $($r.Out)" }
}

# Copies skill\ to the skills folder. A folder there that this installer did not create is kept as a backup.
function Install-Skill([string]$Source, [string]$Target) {
    $marker = Join-Path $Target $script:SkillMarker
    if ((Test-Path -LiteralPath $Target) -and -not (Test-Path -LiteralPath $marker)) {
        $backup = "$Target.backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
        Move-Item -LiteralPath $Target -Destination $backup
        Write-Attention "Já havia uma skill em $Target. A cópia dela ficou em $backup."
    }
    if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Recurse -Force }
    New-Folder $Target | Out-Null
    Copy-Item -Path (Join-Path $Source '*') -Destination $Target -Recurse -Force
    Write-Utf8File $marker "Instalada pelo instalador do borges-android. Ele troca esta pasta a cada atualização.`n"
    Write-Ok "Skill copiada para $Target"
}

function Remove-Skill([string]$Target) {
    if (-not (Test-Path -LiteralPath $Target)) { return }
    if (-not (Test-Path -LiteralPath (Join-Path $Target $script:SkillMarker))) {
        Write-Info "A skill em $Target não foi instalada por este instalador. Não mexi nela."
        return
    }
    Remove-Item -LiteralPath $Target -Recurse -Force
    Write-Ok "Skill removida de $Target"
}
