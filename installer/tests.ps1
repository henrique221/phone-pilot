# Installer tests. No phone, no download, no scheduled task, no change to Claude Code:
#   powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests.ps1
# They also check that every .ps1 parses and that the files have the encoding docs\arquitetura.md asks for.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$repo = Split-Path -Parent $PSScriptRoot
foreach ($part in 'common', 'tools', 'claude', 'components', 'phones', 'posting') { . (Join-Path $PSScriptRoot "$part.ps1") }
$script:Unattended = $true
$script:Passed = 0
$script:Failed = 0

function Test-Case([string]$Name, [scriptblock]$Body) {
    try {
        & $Body
        $script:Passed++
        Write-Host "  ok    $Name" -ForegroundColor Green
    } catch {
        $script:Failed++
        Write-Host "  FALHA $Name`n        $($_.Exception.Message)" -ForegroundColor Red
    }
}

function Assert-Equal($Expected, $Actual, [string]$What = '') {
    if ("$Expected" -cne "$Actual") { throw "$What esperado [$Expected], veio [$Actual]" }
}

function Assert-True($Value, [string]$What) {
    if (-not $Value) { throw "falhou: $What" }
}

function New-TempDir {
    $dir = Join-Path ([System.IO.Path]::GetTempPath()) ('ba-test-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $dir | Out-Null
    return $dir
}

$node = (Get-NodeInfo).Path
if (-not $node) { throw 'Os testes precisam do Node no PATH.' }
$script:Node = $node
$script:ConfigTool = Join-Path $PSScriptRoot 'config-tool.mjs'
$script:ClaudeMcpTool = Join-Path $PSScriptRoot 'claude-mcp.mjs'

Write-Host 'Arquivos'
Test-Case 'todo .ps1 do repositório abre sem erro de sintaxe' {
    $bad = @()
    foreach ($file in Get-ChildItem -LiteralPath $repo -Recurse -Filter '*.ps1' | Where-Object { $_.FullName -notmatch '\\(\.git|bin|node_modules)\\' }) {
        $tokens = $null; $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
        if ($errors.Count) { $bad += "$($file.Name): $($errors[0].Message)" }
    }
    Assert-True (-not $bad.Count) ($bad -join '; ')
}
Test-Case '.ps1 e .cs com BOM; .mjs, .md e .json sem BOM' {
    $bad = @()
    foreach ($file in Get-ChildItem -LiteralPath $repo -Recurse -File | Where-Object { $_.FullName -notmatch '\\(\.git|bin|node_modules)\\' }) {
        $ext = $file.Extension.ToLowerInvariant()
        if (@('.ps1', '.cs', '.mjs', '.md', '.json') -notcontains $ext) { continue }
        $head = New-Object byte[] 3
        $stream = [System.IO.File]::OpenRead($file.FullName)
        try { $read = $stream.Read($head, 0, 3) } finally { $stream.Dispose() }
        $hasBom = $read -eq 3 -and $head[0] -eq 0xEF -and $head[1] -eq 0xBB -and $head[2] -eq 0xBF
        $wantBom = @('.ps1', '.cs') -contains $ext
        if ($hasBom -ne $wantBom) { $bad += $file.FullName.Substring($repo.Length + 1) }
    }
    Assert-True (-not $bad.Count) ("codificação errada: " + ($bad -join ', '))
}
Test-Case 'install.cmd usa CRLF' {
    $bytes = [System.IO.File]::ReadAllBytes((Join-Path $repo 'install.cmd'))
    $lf = 0; $crlf = 0
    for ($i = 0; $i -lt $bytes.Length; $i++) { if ($bytes[$i] -eq 10) { if ($i -gt 0 -and $bytes[$i - 1] -eq 13) { $crlf++ } else { $lf++ } } }
    Assert-True ($crlf -gt 0 -and $lf -eq 0) "LF soltos: $lf"
}

Write-Host 'Node'
Test-Case 'node --test installer\test' {
    $r = Invoke-Native $node @('--test', (Join-Path $PSScriptRoot 'test'))
    Assert-Equal 0 $r.Code ("node --test: " + $r.Out.Split("`n")[-8..-1] -join ' ')
}

Write-Host 'Ajudantes'
Test-Case 'ConvertTo-Choice' {
    $c = ConvertTo-Choice '1, 3' 3
    Assert-True $c.Ok 'aceita 1, 3'
    Assert-Equal '1 3' ($c.Items -join ' ')
    Assert-True (-not (ConvertTo-Choice '4' 3).Ok) 'recusa fora da faixa'
    Assert-True (-not (ConvertTo-Choice '' 3).Ok) 'vazio não é escolha'
    Assert-True (-not (ConvertTo-Choice '0' 3).Ok) '0 só com AllowNone'
    $none = ConvertTo-Choice 'nenhuma' 3 $true
    Assert-True ($none.Ok -and $none.Items.Count -eq 0) 'nenhuma'
}
Test-Case 'Read-Choice sem perguntar devolve o padrão' {
    Assert-Equal '2' ((Read-Choice 'x' 3 @(2)).Items -join ',')
    Assert-Equal 0 @((Read-Choice 'x' 3 @() $true).Items).Count
}
Test-Case 'Resolve-InstallDir: parâmetro, variável, padrão' {
    $saved = $env:BORGES_ANDROID_HOME
    try {
        Assert-Equal 'C:\x\y' (Resolve-InstallDir 'C:\x\y')
        $env:BORGES_ANDROID_HOME = 'C:\z'
        Assert-Equal 'C:\z' (Resolve-InstallDir '')
        Remove-Item Env:\BORGES_ANDROID_HOME
        Assert-Equal (Join-Path $env:USERPROFILE '.borges-android') (Resolve-InstallDir '')
    } finally {
        if ($saved) { $env:BORGES_ANDROID_HOME = $saved } elseif (Test-Path Env:\BORGES_ANDROID_HOME) { Remove-Item Env:\BORGES_ANDROID_HOME }
    }
}
Test-Case 'Test-SamePath ignora maiúsculas e barra no fim' {
    Assert-True (Test-SamePath 'C:\Temp\A\' 'c:\temp\a') 'mesmo caminho'
    Assert-True (-not (Test-SamePath 'C:\Temp\A' 'C:\Temp\B')) 'caminhos diferentes'
}
Test-Case 'ConvertTo-PlainArg troca aspas duplas' {
    Assert-Equal "Página 'Teste'" (ConvertTo-PlainArg ' Página "Teste" ')
}
Test-Case 'Invoke-Native separa saída, erro e código' {
    $r = Invoke-Native $node @('-e', "process.stdout.write('olá'); process.stderr.write('ruim'); process.exit(3)")
    Assert-Equal 3 $r.Code 'código'
    Assert-Equal 'olá' $r.Out 'stdout'
    Assert-Equal 'ruim' $r.Err 'stderr'
}
Test-Case 'Invoke-NodeJson lê um array de um item' {
    $rows = @(Invoke-NodeJson $node (Join-Path $PSScriptRoot 'claude-mcp.mjs') @('get', '--name', 'x', '--scope', 'project', '--cwd', $env:TEMP))
    Assert-Equal 1 $rows.Count
    $one = @(Invoke-NodeJson $node '-e' @('console.log(JSON.stringify([{a:1}]))'))
    Assert-Equal 1 $one.Count 'itens'
    Assert-Equal 1 $one[0].a 'campo'
}

Write-Host 'config.json'
Test-Case 'Set-ConfigValue, Get-ConfigValue e Clear-ConfigValue' {
    $dir = New-TempDir
    try {
        $script:ConfigFile = Join-Path $dir 'config.json'
        [void](Invoke-Config @('init', $script:ConfigFile))
        Set-ConfigValue 'posting.networks.linkedin.account' 'string' 'Página Ação'
        Assert-Equal 'Página Ação' (Get-ConfigValue 'posting.networks.linkedin.account')
        Set-ConfigValue 'posting.fallbackPhones' 'list' 'Um'
        Assert-Equal 1 @(Get-ConfigValue 'posting.fallbackPhones').Count 'lista de um item'
        Clear-ConfigValue 'posting.networks.linkedin.account'
        Assert-Equal '' (Get-ConfigValue 'posting.networks.linkedin.account')
        Assert-Equal 'rehearse' (Get-EffectiveConfig).posting.scheduler.mode
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force }
}

Write-Host 'Celular e postagens, com servidor e adb de mentira'
# A server.mjs that answers `phones` with one Xiaomi, and an adb.cmd that answers the settings and pm calls.
function New-FakePhoneKit([string]$Dir) {
    $server = Join-Path $Dir 'server.mjs'
    Write-Utf8File $server @'
const rows = [{ id: 'XM0TEST00001', serial: 'XM0TEST00001', state: 'device', transport: 'usb', model: 'M0000TEST', manufacturer: 'Xiaomi', android: '13', marketName: 'Phone One', links: [{ id: 'XM0TEST00001', transport: 'usb', state: 'device' }] }];
if (process.argv[2] === 'phones') process.stdout.write(JSON.stringify(rows));
else process.exit(2);
'@
    $adb = Join-Path $Dir 'adb.cmd'
    $batch = @'
@echo off
if "%4"=="settings" echo 1
if "%4"=="pm" (echo package:com.linkedin.android& echo package:com.instagram.android)
'@
    Write-Utf8File $adb ($batch -replace "`r?`n", "`r`n")
    return @{ Server = $server; Adb = $adb }
}

function Use-FakePhoneKit([scriptblock]$Body) {
    $dir = New-TempDir
    $keep = @{ Server = $script:ServerScript; Adb = $script:AdbExe; Config = $script:ConfigFile; HomeDir = $script:HomeDir; AppDir = $script:AppDir }
    try {
        $kit = New-FakePhoneKit $dir
        $script:ServerScript = $kit.Server
        $script:AdbExe = $kit.Adb
        $script:ConfigFile = Join-Path $dir 'config.json'
        $script:HomeDir = $dir
        $script:AppDir = Join-Path $dir 'app'
        [void](Invoke-Config @('init', $script:ConfigFile))
        & $Body
    } finally {
        $script:ServerScript = $keep.Server; $script:AdbExe = $keep.Adb; $script:ConfigFile = $keep.Config
        $script:HomeDir = $keep.HomeDir; $script:AppDir = $keep.AppDir
        Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Test-Case 'Invoke-PhoneWizard com um celular só salva esse celular' {
    Use-FakePhoneKit {
        $phones = @(Invoke-PhoneWizard 'XM0TEST00001' 'Celular de teste' $false)
        Assert-Equal 1 $phones.Count 'celulares salvos'
        $saved = @((Get-EffectiveConfig).phones)
        Assert-Equal 1 $saved.Count 'no config.json'
        Assert-Equal 'Celular de teste' $saved[0].name 'nome'
        Assert-Equal 'Xiaomi' $saved[0].manufacturer 'fabricante'
    }
}

Test-Case 'Invoke-PostingWizard sem perguntar liga só as redes com app no celular' {
    function Install-PosterTask { throw 'o teste não cria tarefa' }
    function Remove-PosterTask { }
    Use-FakePhoneKit {
        [void](Invoke-Config @('add-phone', $script:ConfigFile, '--serial', 'XM0TEST00001', '--name', 'Celular de teste'))
        Invoke-PostingWizard $node
        $c = Get-EffectiveConfig
        Assert-True $c.posting.networks.linkedin.enabled 'linkedin tem app'
        Assert-True $c.posting.networks.instagram.enabled 'instagram tem app'
        Assert-True (-not $c.posting.networks.x.enabled) 'x sem app'
        Assert-True (-not $c.posting.scheduler.enabled) 'robô desligado'
    }
}

Write-Host 'adb e scrcpy'
Test-Case 'Find-CachedZip, Expand-ToolZip e Install-AndroidTool a partir do cache' {
    $dir = New-TempDir
    try {
        $src = Join-Path $dir 'src\fake-tool'
        New-Item -ItemType Directory -Path $src | Out-Null
        Set-Content -LiteralPath (Join-Path $src 'fake.exe') -Value 'não é um programa' -Encoding UTF8
        $cache = Join-Path $dir 'cache'
        New-Item -ItemType Directory -Path $cache | Out-Null
        $zip = Join-Path $cache 'qualquer-nome.zip'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $dir 'src'), $zip)
        $package = @{ Name = 'fake'; Version = '1.2.3'; Size = (Get-Item $zip).Length; Sha256 = (Get-Sha256 $zip); Top = 'fake-tool'; Folder = 'fake'; Exe = 'fake.exe'; Url = 'https://example.invalid/fake.zip'; Terms = '' }
        Assert-Equal $zip (Find-CachedZip $cache $package) 'acha pelo hash'
        $wrong = $package.Clone(); $wrong.Sha256 = '00'
        Assert-Equal '' (Find-CachedZip $cache $wrong) 'hash diferente'
        $tools = Join-Path $dir 'tools'
        $exe = Install-AndroidTool $package $tools $cache
        Assert-True (Test-Path -LiteralPath $exe) 'exe extraído'
        Assert-Equal (Join-Path $tools 'fake\fake.exe') $exe
        Assert-Equal '1.2.3' (Read-ToolVersions $tools)['fake'] 'versions.json'
        Remove-Item -LiteralPath $zip
        Assert-Equal $exe (Install-AndroidTool $package $tools $cache) 'segunda vez não precisa do zip'
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force }
}
Test-Case 'sem cache e sem resposta, não baixa nada' {
    $dir = New-TempDir
    try {
        $package = @{ Name = 'fake'; Version = '1'; Size = 1; Sha256 = '00'; Top = 'x'; Folder = 'x'; Exe = 'x.exe'; Url = 'https://example.invalid/x.zip'; Terms = '' }
        # Defined in this test's scope only: PowerShell looks functions up from the caller's scope.
        function Read-YesNo { return $false }
        $failed = $false
        try { [void](Install-AndroidTool $package (Join-Path $dir 'tools') '') } catch { $failed = $_.Exception.Message -match 'Rode de novo' }
        Assert-True $failed 'recusa com instrução'
    } finally {
        Remove-Item -LiteralPath $dir -Recurse -Force
    }
}
Test-Case 'versões fixas têm URL https, tamanho e SHA-256' {
    foreach ($p in $script:PlatformTools, $script:ScrcpyTool) {
        Assert-True ($p.Url -like 'https://*') "$($p.Name) url"
        Assert-True ($p.Size -gt 1MB) "$($p.Name) tamanho"
        Assert-True ($p.Sha256 -match '^[0-9A-F]{64}$') "$($p.Name) sha256"
    }
}

Test-Case 'Get-AdbVersion separa protocolo e build' {
    $dir = New-TempDir
    try {
        $fake = Join-Path $dir 'adb.cmd'
        Write-Utf8File $fake "@echo off`r`necho Android Debug Bridge version 1.0.41`r`necho Version 37.0.3-14216811`r`necho Installed as C:\fake\adb.exe`r`n"
        $v = Get-AdbVersion $fake
        Assert-Equal '1.0.41' $v.Protocol 'protocolo'
        Assert-Equal '37.0.3' $v.Build 'build'
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host 'Cópia do app'
Test-Case 'Get-AppFiles deixa de fora testes, bin e logs' {
    $parts = @('server', 'poster', 'tray', 'drag', 'skill') | Where-Object { -not (Test-Path -LiteralPath (Join-Path $repo $_)) }
    if ($parts.Count) { throw "faltam pastas no repositório: $($parts -join ', ')" }
    $files = @(Get-AppFiles $repo | ForEach-Object { $_.Relative })
    Assert-True ($files -contains 'server\server.mjs') 'server.mjs'
    Assert-True ($files -contains 'skill\SKILL.md') 'SKILL.md'
    $bad = @($files | Where-Object { $_ -match '\\(test|tests|bin|obj)\\|\.test\.mjs$|\\tests\.ps1$|\.log$' })
    Assert-True (-not $bad.Count) ("não deviam ir: " + ($bad -join ', '))
}
Test-Case 'Copy-AppFiles troca a pasta inteira' {
    $dir = New-TempDir
    try {
        $app = Join-Path $dir 'app'
        New-Item -ItemType Directory -Path (Join-Path $app 'velho') | Out-Null
        Set-Content -LiteralPath (Join-Path $app 'velho\sobra.txt') -Value 'x'
        $count = Copy-AppFiles $repo $app
        Assert-True ($count -gt 10) "copiou $count"
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $app 'velho'))) 'apagou o que sobrou'
        Assert-True (Test-Path -LiteralPath (Join-Path $app 'VERSION')) 'VERSION'
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force }
}

Write-Host 'Claude Code'
Test-Case 'claude mcp add: nome, escopo, -e e -- na ordem certa' {
    $script:HomeDir = 'C:\Users\Voce\.borges-android'
    $script:AppDir = Join-Path $script:HomeDir 'app'
    $script:Node = 'C:\Program Files\nodejs\node.exe'
    $cmd = Get-McpAddCommand 'user'
    Assert-Equal 'mcp add borges-android -s user -e' (($cmd[0..5]) -join ' ')
    Assert-Equal 'BORGES_ANDROID_HOME=C:\Users\Voce\.borges-android' $cmd[6]
    Assert-Equal '--' $cmd[7]
    Assert-Equal 'C:\Program Files\nodejs\node.exe' $cmd[8]
    Assert-Equal 'C:\Users\Voce\.borges-android\app\server\server.mjs' $cmd[9]
    $script:Node = $node
}
Test-Case 'Get-ClaudeExe nunca devolve o claude.ps1' {
    $exe = Get-ClaudeExe
    if ($exe) { Assert-True ($exe -match '\.(exe|cmd)$') $exe }
}
Test-Case 'Install-Skill guarda a skill de outra origem e Remove-Skill só apaga a sua' {
    $dir = New-TempDir
    try {
        $target = Join-Path $dir 'skills\borges-android'
        New-Item -ItemType Directory -Path $target | Out-Null
        Set-Content -LiteralPath (Join-Path $target 'SKILL.md') -Value 'skill de outra pessoa'
        Install-Skill (Join-Path $repo 'skill') $target
        $backup = @(Get-ChildItem -LiteralPath (Join-Path $dir 'skills') -Directory | Where-Object { $_.Name -like 'borges-android.backup-*' })
        Assert-Equal 1 $backup.Count 'backup'
        Assert-True (Test-Path -LiteralPath (Join-Path $target $script:SkillMarker)) 'marca'
        Install-Skill (Join-Path $repo 'skill') $target
        Assert-Equal 1 @(Get-ChildItem -LiteralPath (Join-Path $dir 'skills') -Directory | Where-Object { $_.Name -like 'borges-android.backup-*' }).Count 'sem segundo backup'
        Remove-Skill $target
        Assert-True (-not (Test-Path -LiteralPath $target)) 'removida'
        Remove-Skill $backup[0].FullName
        Assert-True (Test-Path -LiteralPath $backup[0].FullName) 'a de outra origem fica'
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force }
}

Write-Host ''
$color = if ($script:Failed) { 'Red' } else { 'Green' }
Write-Host ("{0} ok, {1} com falha" -f $script:Passed, $script:Failed) -ForegroundColor $color
if ($script:Failed) { exit 1 }
