# Node, adb and scrcpy for the installer. Dot-sourced after common.ps1.

# Pinned versions: the installer always gets the same files and checks them byte for byte.
# Platform-tools: dl.google.com publishes the SHA-1 in https://dl.google.com/android/repository/repository2-3.xml;
# the SHA-256 below was computed from the file that matches it. scrcpy: the release zip on GitHub.
$script:PlatformTools = @{
    Name = 'adb (Android SDK Platform-Tools)'
    Version = '37.0.3'
    Url = 'https://dl.google.com/android/repository/platform-tools_r37.0.3-win.zip'
    Size = 8188601
    Sha256 = '89D108360A3BF2924D3BEA837239EDACCC22FD6FF5BEFD3787C4348A9FE4F09D'
    Top = 'platform-tools'
    Folder = 'platform-tools'
    Exe = 'adb.exe'
    Terms = 'https://developer.android.com/studio/releases/platform-tools'
}
$script:ScrcpyTool = @{
    Name = 'scrcpy'
    Version = '5.0.1'
    Url = 'https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-win64-v5.0.1.zip'
    Size = 11264634
    Sha256 = 'B12A2C4EE8BE317422451FC7DCF8EE20A71B5EA7EF9AD73DDD825A25316227A5'
    Top = 'scrcpy-win64-v5.0.1'
    Folder = 'scrcpy'
    Exe = 'scrcpy.exe'
    Terms = 'https://github.com/Genymobile/scrcpy/blob/master/LICENSE'
}
$script:MinNodeMajor = 22

function Get-NodeInfo([string]$Path) {
    if (-not $Path) {
        $cmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $cmd) {
            $guess = Join-Path $env:ProgramFiles 'nodejs\node.exe'
            if (Test-Path -LiteralPath $guess) { $Path = $guess } else { return $null }
        } else {
            $Path = $cmd.Source
        }
    }
    $version = (Invoke-Native $Path @('--version')).Out
    if ($version -notmatch '^v(\d+)\.') { return $null }
    return @{ Path = $Path; Version = $version.Trim(); Major = [int]$Matches[1] }
}

# Node 22 or newer. Without it, offer winget (it shows its own license prompt; the installer never accepts for you).
function Assert-Node {
    $node = Get-NodeInfo
    if ($node -and $node.Major -ge $script:MinNodeMajor) {
        Write-Ok "Node $($node.Version) em $($node.Path)"
        return $node
    }
    if ($node) { Write-Attention "O Node $($node.Version) é antigo. O borges-android precisa do Node $($script:MinNodeMajor) ou mais novo." }
    else { Write-Attention "O Node não foi encontrado. O borges-android precisa do Node $($script:MinNodeMajor) ou mais novo." }
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget -and -not $script:Unattended -and (Read-YesNo 'Instalar o Node LTS agora pelo winget?' $true)) {
        & $winget.Source install --id OpenJS.NodeJS.LTS -e --source winget
        $node = Get-NodeInfo (Join-Path $env:ProgramFiles 'nodejs\node.exe')
        if ($node -and $node.Major -ge $script:MinNodeMajor) {
            Write-Ok "Node $($node.Version) instalado."
            return $node
        }
    }
    throw "Instale o Node $($script:MinNodeMajor) LTS (https://nodejs.org) e rode o instalador de novo."
}

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Test-PackageFile([string]$Path, [hashtable]$Package) {
    $item = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
    if (-not $item -or $item.Length -ne $Package.Size) { return $false }
    return (Get-Sha256 $Path) -eq $Package.Sha256
}

# A zip in -Cache whose size and SHA-256 match the package, whatever its name.
function Find-CachedZip([string]$Cache, [hashtable]$Package) {
    if (-not $Cache -or -not (Test-Path -LiteralPath $Cache)) { return $null }
    foreach ($file in Get-ChildItem -LiteralPath $Cache -Filter '*.zip' -File -Recurse -Depth 1 -ErrorAction SilentlyContinue) {
        if ($file.Length -eq $Package.Size -and (Get-Sha256 $file.FullName) -eq $Package.Sha256) { return $file.FullName }
    }
    return $null
}

function Save-Download([string]$Url, [string]$Destination) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $client = New-Object System.Net.WebClient
    $client.Headers.Add('User-Agent', 'borges-android-installer')
    try { $client.DownloadFile($Url, $Destination) } finally { $client.Dispose() }
}

# Extracts a zip whose files sit in one top folder and puts that folder at $Destination (replacing it).
function Expand-ToolZip([string]$Zip, [string]$Destination, [string]$Top) {
    $parent = Split-Path -Parent $Destination
    New-Folder $parent | Out-Null
    $work = Join-Path $parent ('.tmp-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($Zip, $work)
        $inner = Join-Path $work $Top
        if (-not (Test-Path -LiteralPath $inner)) { throw "O zip não tem a pasta $Top." }
        if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Recurse -Force }
        Move-Item -LiteralPath $inner -Destination $Destination
    } finally {
        if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Read-ToolVersions([string]$ToolsDir) {
    $file = Join-Path $ToolsDir 'versions.json'
    if (-not (Test-Path -LiteralPath $file)) { return @{} }
    try {
        $raw = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
        $out = @{}
        foreach ($p in $raw.PSObject.Properties) { $out[$p.Name] = [string]$p.Value }
        return $out
    } catch { return @{} }
}

function Write-ToolVersion([string]$ToolsDir, [string]$Folder, [string]$Version) {
    $versions = Read-ToolVersions $ToolsDir
    $versions[$Folder] = $Version
    $lines = @($versions.Keys | Sort-Object | ForEach-Object { '  "{0}": "{1}"' -f $_, $versions[$_] })
    Write-Utf8File (Join-Path $ToolsDir 'versions.json') ("{`n" + ($lines -join ",`n") + "`n}`n")
}

function Get-ProcessPaths([string]$Name) {
    return @(Get-Process -Name $Name -ErrorAction SilentlyContinue | ForEach-Object {
        try { $_.Path } catch { $null }
    } | Where-Object { $_ } | Sort-Object -Unique)
}

function Test-SamePath([string]$A, [string]$B) {
    if (-not $A -or -not $B) { return $false }
    return [System.IO.Path]::GetFullPath($A).TrimEnd('\') -ieq [System.IO.Path]::GetFullPath($B).TrimEnd('\')
}

# Puts one pinned tool in <tools>\<Folder>: from -Cache, else downloaded after a yes. Returns the exe path.
function Install-AndroidTool([hashtable]$Package, [string]$ToolsDir, [string]$Cache) {
    $target = Join-Path (Join-Path $ToolsDir $Package.Folder) $Package.Exe
    $installed = (Read-ToolVersions $ToolsDir)[$Package.Folder]
    if ((Test-Path -LiteralPath $target) -and $installed -eq $Package.Version) {
        Write-Ok "$($Package.Name) $($Package.Version) já está em $(Split-Path -Parent $target)"
        return $target
    }
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($Package.Exe)
    if ((Test-Path -LiteralPath $target) -and @(Get-ProcessPaths $baseName | Where-Object { Test-SamePath $_ $target }).Count) {
        Write-Attention "$($Package.Name) está aberto agora, então não dá para trocar a versão $installed pela $($Package.Version). Fica a que está."
        return $target
    }
    $zip = Find-CachedZip $Cache $Package
    $downloaded = $null
    if ($zip) {
        Write-Info "Usando $zip (conferido)."
    } else {
        $mb = [Math]::Round($Package.Size / 1MB, 1)
        Write-Info "Vou baixar $($Package.Name) $($Package.Version) ($mb MB) de $(([Uri]$Package.Url).Host)."
        Write-Info "Termos: $($Package.Terms)"
        if (-not (Read-YesNo 'Baixar agora?' $true)) { throw "Sem o $($Package.Name) não dá para continuar. Rode de novo com -Cache <pasta com o zip> ou -Adb / -Scrcpy <caminho do programa>." }
        $downloaded = Join-Path ([System.IO.Path]::GetTempPath()) ("borges-android-" + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.zip')
        Save-Download $Package.Url $downloaded
        if (-not (Test-PackageFile $downloaded $Package)) {
            Remove-Item -LiteralPath $downloaded -Force -ErrorAction SilentlyContinue
            throw "O arquivo baixado de $($Package.Url) não confere com o esperado (tamanho ou SHA-256). Nada foi instalado."
        }
        $zip = $downloaded
        Write-Ok 'Baixado e conferido (SHA-256).'
    }
    try {
        Expand-ToolZip $zip (Join-Path $ToolsDir $Package.Folder) $Package.Top
    } finally {
        if ($downloaded) { Remove-Item -LiteralPath $downloaded -Force -ErrorAction SilentlyContinue }
    }
    Write-ToolVersion $ToolsDir $Package.Folder $Package.Version
    Write-Ok "$($Package.Name) $($Package.Version) em $(Split-Path -Parent $target)"
    return $target
}

# `adb version` prints the protocol ("Android Debug Bridge version 1.0.41") and the build ("Version 37.0.3-...").
function Get-AdbVersion([string]$Adb) {
    $out = (Invoke-Native $Adb @('version')).Out
    $protocol = if ($out -cmatch 'Android Debug Bridge version ([\d.]+)') { $Matches[1] } else { '' }
    $build = if ($out -cmatch '(?m)^Version ([\d.]+)') { $Matches[1] } else { '' }
    return @{ Protocol = $protocol; Build = $build }
}

# An adb client whose protocol differs from the running server's kills that server and starts its own, which
# drops every phone in every program using adb; two programs that keep doing it fight forever. Same protocol,
# different builds share one server fine. On a mismatch, say so and let the person pick which adb to keep.
function Select-AdbAgainstRunning([string]$Adb) {
    $mine = Get-AdbVersion $Adb
    foreach ($other in Get-ProcessPaths 'adb') {
        if (Test-SamePath $other $Adb) { continue }
        $theirs = Get-AdbVersion $other
        if (-not $theirs.Protocol -or $theirs.Protocol -eq $mine.Protocol) { continue }
        Write-Attention "Outro adb está rodando: $other (protocolo $($theirs.Protocol), o do instalador é $($mine.Protocol))."
        Write-Info 'Com protocolos diferentes, um adb derruba o servidor do outro, e os celulares caem nos dois programas.'
        if (Read-YesNo 'Usar esse adb em vez do que o instalador trouxe?' $false) { return $other }
        Write-Info 'Mantido o adb do instalador. Se o outro programa voltar a abrir o dele, os dois vão brigar: feche-o ou rode o instalador com -Adb.'
    }
    return $Adb
}

# ffmpeg is optional. With it the agent's screenshots go out as smaller JPEGs and zoom works; the posting guides
# zoom to check the photos before posting. The server looks in WinGet's Links folder and on PATH (resolveTool).
function Find-Ffmpeg {
    $link = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\ffmpeg.exe'
    if (Test-Path -LiteralPath $link) { return $link }
    $cmd = Get-Command ffmpeg -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Install-Ffmpeg {
    $found = Find-Ffmpeg
    if ($found) {
        Write-Ok "ffmpeg em $found"
        return $found
    }
    Write-Attention 'O ffmpeg não está instalado. Ele é opcional, mas sem ele o agente não amplia um pedaço da tela (zoom).'
    Write-Info 'Os guias de postagem usam o zoom para conferir as fotos antes de publicar.'
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget -and -not $script:Unattended -and (Read-YesNo 'Instalar o ffmpeg agora pelo winget (pacote Gyan.FFmpeg.Essentials, licença GPL-3.0)?' $true)) {
        & $winget.Source install --id Gyan.FFmpeg.Essentials -e --source winget
        $found = Find-Ffmpeg
        if ($found) {
            Write-Ok "ffmpeg em $found"
            return $found
        }
        Write-Attention 'O winget terminou, mas o ffmpeg ainda não aparece.'
    }
    Write-Info 'Para instalar depois: winget install Gyan.FFmpeg.Essentials, ou rode o instalador com -Ffmpeg <caminho do ffmpeg.exe>.'
    return $null
}

function Resolve-GivenExe([string]$Path, [string]$What) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "$What não encontrado em $Path." }
    return [System.IO.Path]::GetFullPath($Path)
}
