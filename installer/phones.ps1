# The phone step: finds the phone in adb, waits for the debugging prompt, names it, and checks the things
# that most often get in the way (Xiaomi input permission, screen timeout, Wi-Fi). Dot-sourced after common.ps1.

function Get-PhoneRows([switch]$Details) {
    $arguments = @('phones')
    if ($Details) { $arguments += '--details' }
    return @(Invoke-NodeJson $script:Node $script:ServerScript $arguments)
}

function Show-PhoneSetupHelp {
    Write-Info 'No celular:'
    Write-Info '  1. Em Configurações > Sobre o telefone, toque 7 vezes em "Número da versão".'
    Write-Info '     No Xiaomi, o nome é "Versão do MIUI" ou "Versão do SO".'
    Write-Info '  2. Em Opções do desenvolvedor, ligue "Depuração USB".'
    Write-Info '     No Xiaomi, ligue também "Depuração USB (Configurações de segurança)".'
    Write-Info '  3. Ligue o celular no PC com um cabo que passa dados. Alguns cabos só carregam.'
    Write-Info '  4. No aviso "Permitir depuração USB?", marque "Sempre permitir deste computador" e toque em Permitir.'
    Write-Info 'O passo a passo de cada marca está em docs\celulares.md.'
}

function Format-PhoneLine($Phone) {
    $label = if ($Phone.marketName) { $Phone.marketName } elseif ($Phone.model) { $Phone.model } else { $Phone.serial }
    $parts = @()
    if ($Phone.manufacturer) { $parts += $Phone.manufacturer }
    if ($Phone.android) { $parts += "Android $($Phone.android)" }
    $parts += $(if ($Phone.transport -eq 'wifi') { 'Wi-Fi' } else { 'cabo' })
    $parts += "serial $($Phone.serial)"
    return "$label ($($parts -join ', '))"
}

# The phones ready in adb. Waits while one asks for permission and, interactively, until one shows up.
function Find-ReadyPhones {
    $told = @{}
    $deadline = (Get-Date).AddSeconds(90)
    while ($true) {
        $rows = @(Get-PhoneRows -Details | Where-Object { $_.id })
        $ready = @($rows | Where-Object { $_.state -eq 'device' })
        $asking = @($rows | Where-Object { @('unauthorized', 'authorizing') -contains $_.state })
        foreach ($phone in $asking) {
            if ($told[$phone.serial]) { continue }
            $told[$phone.serial] = $true
            Write-Attention "$(Format-PhoneLine $phone) espera você tocar em Permitir no aviso do celular."
            Write-Info 'Se o aviso sumiu, desligue e ligue de novo a Depuração USB, ou tire e ponha o cabo.'
        }
        $timeLeft = (Get-Date) -lt $deadline
        if ($asking.Count -and $timeLeft) { Start-Sleep -Seconds 2; continue }
        if ($ready.Count) { return $ready }
        if ($script:Unattended) {
            if ($timeLeft) { Start-Sleep -Seconds 3; continue }
            throw 'Nenhum celular pronto no adb. Ligue o cabo, permita a depuração USB e rode o instalador de novo.'
        }
        Write-Attention 'Nenhum celular pronto no adb.'
        foreach ($phone in $rows | Where-Object { @('device', 'unauthorized', 'authorizing') -notcontains $_.state }) {
            Write-Info "$($phone.id) aparece como `"$($phone.state)`". Tire e ponha o cabo."
        }
        Show-PhoneSetupHelp
        $answer = Read-Answer 'Tecle Enter para procurar de novo, ou p para pular o celular por agora' ''
        if ($answer -match '^[pP]') { return @() }
        $deadline = (Get-Date).AddSeconds(90)
    }
}

function Select-Phones([object[]]$Ready, [string]$Wanted) {
    if ($Wanted) {
        $hit = @($Ready | Where-Object { $_.serial -eq $Wanted -or $_.id -eq $Wanted })
        if (-not $hit.Count) { throw "O celular $Wanted não está pronto no adb." }
        return $hit
    }
    if ($Ready.Count -eq 1) {
        Write-Ok "Achei: $(Format-PhoneLine $Ready[0])"
        return $Ready
    }
    Write-Info 'Celulares prontos no adb:'
    for ($i = 0; $i -lt $Ready.Count; $i++) { Write-Info ('  {0}. {1}' -f ($i + 1), (Format-PhoneLine $Ready[$i])) }
    $choice = Read-Choice 'Quais configurar? Números separados por vírgula' $Ready.Count @(1)
    return @($choice.Items | ForEach-Object { $Ready[$_ - 1] })
}

# Writes the phone into config.json, asking its name and what it is for. Returns the saved entry.
function Save-Phone($Phone, [string]$Name) {
    $config = Get-EffectiveConfig
    $existing = @($config.phones | Where-Object { $_.serial -eq $Phone.serial }) | Select-Object -First 1
    $suggest = if ($Name) { $Name } elseif ($existing) { $existing.name } elseif ($Phone.marketName) { $Phone.marketName } elseif ($Phone.model) { $Phone.model } else { $Phone.serial }
    if (-not $Name) { $Name = Read-Answer 'Nome curto para este celular (vira o título da janela e o nome que o agente usa)' $suggest }
    $useNow = if ($existing -and $existing.use) { $existing.use } else { '' }
    $use = Read-Answer 'Para que serve este celular? O agente lê isto. Enter deixa como está' $useNow
    $makeDefault = $false
    if (@($config.phones | Where-Object { $_.serial -ne $Phone.serial }).Count) {
        $isDefault = $existing -and $existing.default
        $makeDefault = Read-YesNo 'Usar este como o celular padrão, o que o agente usa quando ninguém diz qual?' ([bool]$isDefault)
    }
    $arguments = @('add-phone', $script:ConfigFile, '--serial', $Phone.serial, '--name', (ConvertTo-PlainArg $Name))
    foreach ($field in @('model', 'manufacturer', 'android')) {
        $value = ConvertTo-PlainArg ([string]$Phone.$field)
        if ($value) { $arguments += @("--$field", $value) }
    }
    $use = ConvertTo-PlainArg $use
    if ($use) { $arguments += @('--use', $use) }
    if ($makeDefault) { $arguments += '--default' }
    $saved = (Invoke-Config $arguments) | ConvertFrom-Json
    $extra = if ($saved.default) { ', é o padrão' } else { '' }
    Write-Ok "$($saved.name) salvo no config.json (portas da janela $($saved.ports)$extra)."
    return $saved
}

# Xiaomi, Redmi and POCO refuse injected input until "Depuração USB (Configurações de segurança)" is on.
# KEYCODE_UNKNOWN (0) does nothing on screen, so it is a safe probe.
function Test-PhoneInput($Phone) {
    if ("$($Phone.manufacturer) $($Phone.model) $($Phone.marketName)" -notmatch '(?i)xiaomi|redmi|poco') { return $true }
    for ($try = 1; $try -le 3; $try++) {
        $r = Invoke-Native $script:AdbExe @('-s', $Phone.id, 'shell', 'input', 'keyevent', '0')
        if ("$($r.Out) $($r.Err)" -notmatch 'INJECT_EVENTS') {
            Write-Ok 'O celular aceita toques vindos do PC.'
            return $true
        }
        Write-Attention 'Este Xiaomi ainda não aceita toques vindos do PC.'
        Write-Info 'Em Opções do desenvolvedor, ligue "Depuração USB (Configurações de segurança)".'
        Write-Info 'O Xiaomi pede login na conta Mi e, em alguns modelos, um chip no celular.'
        if ($script:Unattended) { break }
        Wait-Enter 'Ligue a opção no celular.'
    }
    Write-Attention 'Sem essa opção o agente vê a tela mas não consegue tocar. Dá para ligar depois.'
    return $false
}

function Show-PhoneTips($Phone) {
    $stay = (Invoke-Native $script:AdbExe @('-s', $Phone.id, 'shell', 'settings', 'get', 'global', 'stay_on_while_plugged_in')).Out
    if ($stay -eq '0') {
        Write-Info 'Dica: em Opções do desenvolvedor, ligue "Permanecer ativo". A tela fica acesa enquanto o celular carrega.'
    }
    Write-Info 'Se o celular tem senha ou PIN na tela de bloqueio, o agente para quando a tela bloqueia. Só você desbloqueia.'
}

function Get-AndroidMajor($Phone) {
    $text = [string]$Phone.android
    if ($text -match '^(\d+)') { return [int]$Matches[1] }
    return 0
}

function Test-WifiLink([string]$Serial) {
    $row = @(Get-PhoneRows | Where-Object { $_.serial -eq $Serial }) | Select-Object -First 1
    if (-not $row) { return @{ Ok = $false; Heard = $null } }
    $wifi = @($row.links | Where-Object { $_.transport -eq 'wifi' -and $_.state -eq 'device' })
    return @{ Ok = [bool]$wifi.Count; Heard = $row.mdns }
}

# Android's wireless debugging. A phone that already allowed this PC over USB accepts it over Wi-Fi too;
# pairing with a code is the fallback.
function Connect-PhoneWifi($Phone) {
    if ((Get-AndroidMajor $Phone) -lt 11) {
        Write-Info 'A depuração sem fio precisa do Android 11 ou mais novo. Este celular fica no cabo.'
        return $false
    }
    Write-Info 'No celular, em Opções do desenvolvedor, ligue "Depuração sem fio" e confirme a rede.'
    Write-Info 'O PC e o celular precisam estar na mesma rede Wi-Fi.'
    Write-Info 'Se o Windows perguntar se o adb pode usar a rede, permita nas redes privadas.'
    Wait-Enter 'Ligue a Depuração sem fio.'
    for ($round = 1; $round -le 2; $round++) {
        $deadline = (Get-Date).AddSeconds(40)
        $refused = $false
        while ((Get-Date) -lt $deadline -and -not $refused) {
            $link = Test-WifiLink $Phone.serial
            if ($link.Ok) {
                Write-Ok 'Ligado pelo Wi-Fi também. Sem o cabo, o agente acha o celular pela rede.'
                return $true
            }
            if ($link.Heard) {
                $r = Invoke-Native $script:AdbExe @('connect', $link.Heard)
                $text = "$($r.Out) $($r.Err)"
                if ($text -match 'failed to authenticate|unauthorized|refused|failed to connect') { $refused = $true }
            }
            Start-Sleep -Seconds 3
        }
        if ($round -eq 2 -or $script:Unattended) { break }
        Write-Attention 'O PC ainda não entrou pelo Wi-Fi. Vamos parear com um código.'
        Write-Info 'No celular, dentro de "Depuração sem fio", toque em "Parear dispositivo com código de pareamento".'
        $address = Read-Answer 'Digite o IP e a porta dessa tela, como 192.168.0.10:37123' ''
        $code = Read-Answer 'Digite o código de pareamento de 6 dígitos' ''
        if (-not $address -or -not $code) { break }
        $r = Invoke-Native $script:AdbExe @('pair', $address.Trim(), $code.Trim())
        if ("$($r.Out) $($r.Err)" -notmatch 'Successfully paired') {
            Write-Attention "O pareamento não deu certo: $("$($r.Out) $($r.Err)".Trim())"
            break
        }
        Write-Ok 'Pareado.'
    }
    Write-Attention 'Não deu para ligar pelo Wi-Fi agora. O cabo continua funcionando. Veja docs\celulares.md.'
    return $false
}

function Test-PhoneMirror($Saved) {
    if ($script:Unattended) { return }
    if (-not (Read-YesNo 'Abrir a tela do celular numa janela do PC para testar?' $true)) { return }
    try {
        $r = Invoke-NodeJson $script:Node $script:ServerScript @('mirror', $Saved.serial)
        Write-Ok "Janela $($r.status): $($r.title). Pode fechar quando quiser."
    } catch {
        Write-Attention "A janela não abriu: $($_.Exception.Message)"
    }
}

# The whole step. Returns the phones it saved.
function Invoke-PhoneWizard([string]$WantedSerial, [string]$WantedName, [bool]$Wifi) {
    if (-not $script:Unattended) {
        Show-PhoneSetupHelp
        Wait-Enter 'Quando o celular estiver no cabo,'
    }
    $ready = @(Find-ReadyPhones)
    if (-not $ready.Count) {
        Write-Attention 'Nenhum celular configurado agora. Para configurar depois: install.cmd -AddPhone'
        return @()
    }
    $saved = @()
    $picked = @(Select-Phones $ready $WantedSerial)
    foreach ($phone in $picked) {
        Write-Title (Format-PhoneLine $phone)
        $name = if ($picked.Count -eq 1) { $WantedName } else { '' }
        $entry = Save-Phone $phone $name
        [void](Test-PhoneInput $phone)
        Show-PhoneTips $phone
        $useWifi = if ($script:Unattended) { $Wifi } else { Read-YesNo 'Quer usar este celular também sem o cabo, pelo Wi-Fi?' $Wifi }
        if ($useWifi -and $phone.transport -ne 'wifi') { [void](Connect-PhoneWifi $phone) }
        Test-PhoneMirror $entry
        $saved += $entry
    }
    return $saved
}
