# The posting step: which networks, which account on each, approval before publishing, which phone posts,
# and the robot that publishes a queue. Everything lands in config.json (posting.*). Dot-sourced after common.ps1.

# The apps on the phone, as @{ Known; List }: Known is false when the phone is not in adb right now.
function Get-InstalledPackages([string]$Serial) {
    $unknown = @{ Known = $false; List = @() }
    if (-not $Serial) { return $unknown }
    $row = @(Get-PhoneRows | Where-Object { $_.serial -eq $Serial -and $_.state -eq 'device' }) | Select-Object -First 1
    if (-not $row) { return $unknown }
    $r = Invoke-Native $script:AdbExe @('-s', $row.id, 'shell', 'pm', 'list', 'packages')
    if ($r.Code -ne 0) { return $unknown }
    return @{ Known = $true; List = @($r.Out -split "`n" | ForEach-Object { ($_ -replace '^package:', '').Trim() } | Where-Object { $_ }) }
}

function Set-ConfigText([string]$Key, [string]$Value) {
    $Value = ConvertTo-PlainArg $Value
    if ($Value) { Set-ConfigValue $Key 'string' $Value } else { Clear-ConfigValue $Key }
}

function Set-ConfigBool([string]$Key, [bool]$Value) {
    Set-ConfigValue $Key 'bool' $(if ($Value) { 'true' } else { 'false' })
}

# The phone that posts and the backups. With one phone there is nothing to ask: the default posts.
function Select-PostingPhones($Config) {
    $phones = @($Config.phones)
    if ($phones.Count -lt 2) {
        Clear-ConfigValue 'posting.phone'
        Clear-ConfigValue 'posting.fallbackPhones'
        return $(if ($phones.Count) { $phones[0] } else { $null })
    }
    Write-Info 'Celulares configurados:'
    for ($i = 0; $i -lt $phones.Count; $i++) {
        $mark = if ($phones[$i].default) { ' (padrão)' } else { '' }
        Write-Info ('  {0}. {1}{2}' -f ($i + 1), $phones[$i].name, $mark)
    }
    $current = 0
    for ($i = 0; $i -lt $phones.Count; $i++) {
        if (($Config.posting.phone -and $phones[$i].name -eq $Config.posting.phone) -or (-not $Config.posting.phone -and $phones[$i].default)) { $current = $i + 1 }
    }
    if (-not $current) { $current = 1 }
    $main = $phones[(Read-Choice 'Qual celular posta? Um número' $phones.Count @($current)).Items[0] - 1]
    if ($main.default) { Clear-ConfigValue 'posting.phone' } else { Set-ConfigText 'posting.phone' $main.name }
    $backupNow = @()
    for ($i = 0; $i -lt $phones.Count; $i++) { if (@($Config.posting.fallbackPhones) -contains $phones[$i].name) { $backupNow += ($i + 1) } }
    $backups = (Read-Choice 'Algum celular de reserva, para quando esse não responder? Números, ou 0 para nenhum' $phones.Count $backupNow $true).Items
    $names = @($backups | ForEach-Object { $phones[$_ - 1].name } | Where-Object { $_ -ne $main.name } | ForEach-Object { ConvertTo-PlainArg ($_ -replace ',', ' ') })
    if ($names.Count) { Set-ConfigValue 'posting.fallbackPhones' 'list' ($names -join ',') } else { Clear-ConfigValue 'posting.fallbackPhones' }
    return $main
}

# Turns networks on and off. The default answer is the networks already on whose app is on the phone.
function Select-Networks($Config, $Packages) {
    $networks = $Config.posting.networks
    $names = @($networks.PSObject.Properties | ForEach-Object { $_.Name })
    $defaults = @()
    Write-Info 'Redes:'
    for ($i = 0; $i -lt $names.Count; $i++) {
        $net = $networks.($names[$i])
        $hasApp = $Packages.List -contains $net.package
        $app = ''
        if ($Packages.Known) { $app = if ($hasApp) { ', app instalado' } else { ', sem o app no celular' } }
        $state = if ($net.enabled) { 'ligada' } else { 'desligada' }
        Write-Info ('  {0}. {1} ({2}{3})' -f ($i + 1), $net.label, $state, $app)
        $isOn = $net.enabled -and ((-not $Packages.Known) -or $hasApp)
        if ($isOn) { $defaults += ($i + 1) }
    }
    $picked = (Read-Choice 'Em quais redes o agente pode postar? Números, ou 0 para nenhuma' $names.Count $defaults $true).Items
    $enabled = @()
    for ($i = 0; $i -lt $names.Count; $i++) {
        $on = $picked -contains ($i + 1)
        Set-ConfigBool "posting.networks.$($names[$i]).enabled" $on
        if ($on) { $enabled += $names[$i] }
    }
    return , $enabled
}

function Read-Accounts($Config, [string[]]$Enabled) {
    foreach ($name in $Enabled) {
        $net = $Config.posting.networks.$name
        $account = Read-Answer "Conta ou página para postar no $($net.label). Enter usa a conta logada no app" $net.account
        Set-ConfigText "posting.networks.$name.account" $account
    }
    $ascii = @($Enabled | Where-Object { $Config.posting.networks.$_.asciiCaptionOnly } | ForEach-Object { $Config.posting.networks.$_.label })
    if ($ascii.Count) {
        Write-Info "No $($ascii -join ', ') o agente digita a legenda no campo do app, e o adb só digita letras sem acento."
        Write-Info 'Uma legenda com acento ou emoji não sai por lá. Nas outras redes o texto vai exato.'
    }
}

function Set-Scheduler($Config, [string]$Node) {
    $s = $Config.posting.scheduler
    Write-Info 'O robô publica sozinho os posts que você deixa na pasta posts\queue, na hora marcada em cada um.'
    Write-Info 'Ele usa o Claude Code sem janela, com as mesmas ferramentas e os mesmos guias do agente.'
    $robot = Read-YesNo 'Ligar o robô de postagens?' ([bool]$s.enabled)
    if ($robot -and -not (Get-ClaudeExe)) {
        Write-Attention 'O robô precisa do Claude Code (comando claude). Instale e rode install.cmd -Posting.'
        $robot = $false
    }
    if (-not $robot) {
        Set-ConfigBool 'posting.scheduler.enabled' $false
        Remove-PosterTask $script:HomeDir $Node
        return $false
    }
    Write-Attention 'Cada rede tem regras sobre postagem automática. A conta é sua e você responde por ela.'
    $rehearse = Read-YesNo 'Começar em modo ensaio? O robô faz tudo menos tocar no botão final, e descarta o rascunho' ($s.mode -ne 'publish')
    Set-ConfigValue 'posting.scheduler.mode' 'string' $(if ($rehearse) { 'rehearse' } else { 'publish' })
    Write-Info "Limites agora: das $($s.activeHours.from) às $($s.activeHours.to), até $($s.maxPostsPerDay) posts por dia, $($s.minMinutesBetweenPosts) minutos entre posts. O robô olha a fila a cada $($s.everyMinutes) minutos."
    if (Read-YesNo 'Mudar esses limites?' $false) {
        Set-ConfigValue 'posting.scheduler.activeHours.from' 'string' (Read-Time 'Começa a postar às (hh:mm)' $s.activeHours.from)
        Set-ConfigValue 'posting.scheduler.activeHours.to' 'string' (Read-Time 'Para de postar às (hh:mm)' $s.activeHours.to)
        Set-ConfigValue 'posting.scheduler.maxPostsPerDay' 'number' (Read-Number 'No máximo quantos posts por dia' $s.maxPostsPerDay 1 100)
        Set-ConfigValue 'posting.scheduler.minMinutesBetweenPosts' 'number' (Read-Number 'Quantos minutos no mínimo entre dois posts' $s.minMinutesBetweenPosts 0 1440)
        Set-ConfigValue 'posting.scheduler.everyMinutes' 'number' (Read-Number 'De quantos em quantos minutos o robô olha a fila' $s.everyMinutes 1 1440)
    }
    Set-ConfigBool 'posting.scheduler.enabled' $true
    return (Install-PosterTask $script:HomeDir $Node)
}

function Invoke-PostingWizard([string]$Node) {
    $config = Get-EffectiveConfig
    Write-Info 'O agente pode postar nas redes pelo app de cada rede no celular, como você faria com o dedo.'
    Write-Info 'Ele segue um guia por rede. Com a aprovação ligada, mostra o post e espera o seu OK antes do botão final.'
    $through = Read-YesNo 'Deixar o agente postar nas redes pelo celular?' ([bool]$config.posting.throughPhone)
    Set-ConfigBool 'posting.throughPhone' $through
    if (-not $through) {
        if ($config.posting.scheduler.enabled) {
            Set-ConfigBool 'posting.scheduler.enabled' $false
            Remove-PosterTask $script:HomeDir $Node
        }
        Write-Ok 'Postagem pelo celular desligada.'
        return
    }
    $main = Select-PostingPhones $config
    $packages = Get-InstalledPackages $(if ($main) { $main.serial } else { '' })
    if ($main -and -not $packages.Known) { Write-Info "$($main.name) não está no adb agora, então não deu para ver quais apps ele tem." }
    $enabled = Select-Networks $config $packages
    Read-Accounts $config $enabled
    $approval = Read-YesNo 'Antes de publicar, o agente mostra o post e espera o seu OK na conversa?' ([bool]$config.posting.needsApproval)
    Set-ConfigBool 'posting.needsApproval' $approval
    if (-not $approval) { Write-Attention 'Sem aprovação, o agente publica assim que você pedir na conversa, sem mostrar antes.' }
    [void](Set-Scheduler (Get-EffectiveConfig) $Node)
    $final = Get-EffectiveConfig
    $labels = @($enabled | ForEach-Object { $final.posting.networks.$_.label })
    $robot = if ($final.posting.scheduler.enabled) { "ligado, modo $(if ($final.posting.scheduler.mode -eq 'publish') { 'publicar' } else { 'ensaio' })" } else { 'desligado' }
    Write-Ok "Redes: $(if ($labels.Count) { $labels -join ', ' } else { 'nenhuma' }). Aprovação: $(if ($approval) { 'sim' } else { 'não' }). Robô: $robot."
    Write-Info "Os guias de cada rede ficam em $(Join-Path $script:AppDir 'poster\recipes'). Para mudar um, copie para $(Join-Path $script:HomeDir 'recipes') e edite a cópia."
}
