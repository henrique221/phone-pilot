# Tests for the tray icon: what needs no phone, no adb, no window and no scheduled task.
# Run from the repository: powershell -NoProfile -ExecutionPolicy Bypass -File tray\tests.ps1 (exit code 1 on failure).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'phones.ps1')
$script:failed = 0
$Scratch = Join-Path ([IO.Path]::GetTempPath()) ('borges-android-tray-tests-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($Scratch)

function Assert-Same($Actual, $Expected, [string]$Name) {
    $a = ConvertTo-Json -InputObject $Actual -Compress -Depth 5
    $e = ConvertTo-Json -InputObject $Expected -Compress -Depth 5
    if ($a -ceq $e) { "ok     $Name" } else { $script:failed++; "FALHOU $Name`n       esperado: $e`n       veio:     $a" }
}

function New-TestFile([string]$Name, [string]$Text, [switch]$Bom) {
    $path = Join-Path $Scratch $Name
    [void][IO.Directory]::CreateDirectory((Split-Path $path))
    [IO.File]::WriteAllText($path, $Text, [Text.UTF8Encoding]::new([bool]$Bom))
    $path
}

# Runs a script in a Windows PowerShell of its own: its exit code, its output and its error stream apart (with
# stderr redirected, PowerShell also writes progress records there).
function Invoke-ChildPowerShell([string]$Script) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $info.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Script))
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($info)
    try {
        $out = $process.StandardOutput.ReadToEndAsync()
        $err = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(120000)) {
            try { $process.Kill() } catch { }
            return [pscustomobject]@{ Code = -1; Out = ''; Err = 'não terminou em 120 s' }
        }
        [pscustomobject]@{ Code = $process.ExitCode; Out = $out.Result.Trim(); Err = $err.Result.Trim() }
    } finally {
        $process.Dispose()
    }
}

try {
    # --- config.json

    $missing = Read-TrayConfig (Join-Path $Scratch 'nao-existe\config.json')
    Assert-Same @($missing.Exists, $missing.Error, $missing.Adb, $missing.Known.Count) @($false, '', '', 0) 'config: sem arquivo, o padrão e nenhum erro'
    $broken = Read-TrayConfig (New-TestFile 'quebrado\config.json' '{ "phones": [ { "serial": "R5CT11111111", ')
    Assert-Same @($broken.Exists, $broken.Known.Count, $broken.Adb) @($true, 0, '') 'config: JSON quebrado dá o padrão'
    Assert-Same ($broken.Error -like 'config.json inválido (*); usando o padrão.') $true 'config: JSON quebrado dá um erro para o log'
    $empty = Read-TrayConfig (New-TestFile 'vazio\config.json' "  `r`n")
    Assert-Same @([bool]$empty.Error, $empty.Known.Count) @($true, 0) 'config: arquivo vazio conta como quebrado'

    $text = @'
{
  "adb": "C:\\Users\\voce\\.borges-android\\tools\\platform-tools\\adb.exe",
  "phones": [
    { "serial": "R5CT11111111", "name": "Galaxy A54", "model": "SM-A546E", "default": true },
    { "serial": "XM0TEST00001", "name": "  ", "model": "2201117TG" },
    { "serial": "R5CT11111111", "name": "Repetido" },
    { "name": "Sem serial" },
    "texto solto",
    { "serial": " R5CT22222222 " }
  ]
}
'@
    $cfg = Read-TrayConfig (New-TestFile 'nomes\config.json' $text -Bom)
    Assert-Same $cfg.Error '' 'config: arquivo com BOM é lido sem erro'
    Assert-Same @($cfg.Known.Keys) @('R5CT11111111', 'XM0TEST00001', 'R5CT22222222') 'config: celulares na ordem do arquivo, sem repetido e sem serial'
    Assert-Same @($cfg.Known.Values | ForEach-Object { $_.Name }) @('Galaxy A54', '2201117TG', 'R5CT22222222') 'config: o nome, senão o modelo, senão o serial'
    Assert-Same $cfg.Adb 'C:\Users\voce\.borges-android\tools\platform-tools\adb.exe' 'config: caminho do adb'
    $one = Read-TrayConfig (New-TestFile 'um\config.json' '{ "phones": [ { "serial": "XM0TEST00001", "name": "Xiaomi de testes" } ] }')
    Assert-Same @(@($one.Known.Keys), $one.Known['XM0TEST00001'].Name) @(@('XM0TEST00001'), 'Xiaomi de testes') 'config: lista com um celular só'
    $notList = Read-TrayConfig (New-TestFile 'objeto\config.json' '{ "phones": { "serial": "R5CT11111111" }, "adb": 7 }')
    Assert-Same @($notList.Known.Count, $notList.Error, $notList.Adb) @(0, '', '7') 'config: phones que não é lista fica de fora'
    $array = Read-TrayConfig (New-TestFile 'lista\config.json' '[ { "serial": "R5CT11111111" } ]')
    Assert-Same @($array.Exists, $array.Known.Count, $array.Error) @($true, 0, '') 'config: JSON que não é objeto dá o padrão, como no servidor'

    # --- The installation folder, adb, node and the server

    Assert-Same (Get-TrayHome 'C:\Users\voce\minha pasta\' 'C:\Users\voce\outra' 'C:\Users\voce') 'C:\Users\voce\minha pasta' 'pasta: -HomeDir primeiro, sem a barra do fim'
    Assert-Same (Get-TrayHome '' ' C:\Users\voce\.ba ' 'C:\Users\voce') 'C:\Users\voce\.ba' 'pasta: depois BORGES_ANDROID_HOME'
    Assert-Same (Get-TrayHome '' '' 'C:\Users\voce') 'C:\Users\voce\.borges-android' 'pasta: senão %USERPROFILE%\.borges-android'
    Assert-Same (Get-TrayConfigPath 'C:\Users\voce\.borges-android' '') 'C:\Users\voce\.borges-android\config.json' 'config: <pasta>\config.json'
    Assert-Same (Get-TrayConfigPath 'C:\Users\voce\.borges-android' 'C:\Users\voce\outro.json') 'C:\Users\voce\outro.json' 'config: BORGES_ANDROID_CONFIG vence, como no servidor'

    $adbHome = Join-Path $Scratch 'casa'
    $bundled = New-TestFile 'casa\tools\platform-tools\adb.exe' ''
    $configured = New-TestFile 'outro\adb.exe' ''
    Assert-Same (Resolve-TrayAdb $adbHome $configured 'C:\Ferramentas\adb.exe') 'C:\Ferramentas\adb.exe' 'adb: BORGES_ADB primeiro, mesmo sem conferir o arquivo'
    Assert-Same (Resolve-TrayAdb $adbHome $configured '') $configured 'adb: depois o do config.json, se o arquivo existe'
    Assert-Same (Resolve-TrayAdb $adbHome (Join-Path $Scratch 'sumiu\adb.exe') '') $bundled 'adb: o do config.json que não existe passa a vez para o de tools\'
    Assert-Same (Resolve-TrayAdb $adbHome '' '  ') $bundled 'adb: sem config e BORGES_ADB em branco, o de tools\'
    Assert-Same (Resolve-TrayAdb (Join-Path $Scratch 'vazia') '' '') 'adb' 'adb: sem nada disso, o do PATH'

    $fakeNode = New-TestFile 'node\node.exe' ''
    Assert-Same (Resolve-TrayNode $fakeNode) $fakeNode 'node: -Node vence o PATH'
    Assert-Same (Resolve-TrayNode (Join-Path $Scratch 'sem\node.exe')) (Join-Path $Scratch 'sem\node.exe') 'node: -Node que não existe fica para o erro do clique'
    Assert-Same (Get-TrayServerPath) (Join-Path (Split-Path $PSScriptRoot) 'server\server.mjs') 'servidor: server\server.mjs ao lado da pasta do ícone'

    # --- Names in Windows (docs/arquitetura.md), the task's command line and this tray's processes

    Assert-Same @($BorgesTray.TaskName, $BorgesTray.ShortcutName, $BorgesTray.Mutex, $BorgesTray.ExitEvent) @('borges-android bandeja', 'Celulares (borges-android).lnk', 'Local\BorgesAndroid.Tray', 'Local\BorgesAndroid.Tray.Exit') 'nomes no Windows: os de docs\arquitetura.md'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $cmd = Get-TrayCommand 'C:\Users\voce\.borges-android\app\tray\tray.ps1' 'C:\Users\voce\.borges-android' ''
    Assert-Same $cmd.Program (Join-Path $env:SystemRoot 'System32\conhost.exe') 'tarefa: roda pelo conhost'
    Assert-Same $cmd.Arguments ('--headless "{0}" -NoProfile -ExecutionPolicy Bypass -STA -File "C:\Users\voce\.borges-android\app\tray\tray.ps1" -HomeDir "C:\Users\voce\.borges-android"' -f $ps) 'tarefa: a linha de comando'
    Assert-Same $cmd.WorkingDirectory 'C:\Users\voce\.borges-android\app\tray' 'tarefa: começa na pasta do ícone'
    $cmd = Get-TrayCommand 'C:\Users\Ana Maria\.borges-android\app\tray\tray.ps1' 'E:\' 'C:\Program Files\nodejs\node.exe'
    Assert-Same $cmd.Arguments ('--headless "{0}" -NoProfile -ExecutionPolicy Bypass -STA -File "C:\Users\Ana Maria\.borges-android\app\tray\tray.ps1" -HomeDir "E:\\" -Node "C:\Program Files\nodejs\node.exe"' -f $ps) 'tarefa: espaços, -Node e a barra do fim dobrada'

    $installed = 'C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -File "C:\Users\voce\.borges-android\app\tray\tray.ps1" -HomeDir "C:\Users\voce\.borges-android"'
    Assert-Same (Test-TrayCommandLine $installed) $true 'processo: o ícone instalado'
    Assert-Same (Test-TrayCommandLine '"powershell.exe" -STA -file C:\src\borges-android\tray\tray.ps1') $true 'processo: o ícone do repositório, sem aspas'
    Assert-Same (Test-TrayCommandLine 'powershell.exe -NoProfile -STA -File "C:\Users\voce\scripts\outro-icone\bandeja.ps1"') $false 'processo: outro ícone de bandeja fica de fora'
    Assert-Same (Test-TrayCommandLine 'powershell.exe -STA -File "C:\Users\voce\scripts\tray\tray.ps1.bak"') $false 'processo: outro arquivo com nome parecido fica de fora'
    Assert-Same (Test-TrayCommandLine 'powershell.exe -File C:\src\copia.ps1 C:\Users\voce\.borges-android\app\tray\tray.ps1') $false 'processo: script que só recebe o caminho do ícone fica de fora'
    Assert-Same (Test-TrayCommandLine 'powershell.exe -NoProfile -File "C:\Users\voce\.borges-android\app\tray\install-tray.ps1" -Remove') $false 'processo: o instalador não é o ícone'
    Assert-Same (Test-TrayCommandLine 'powershell.exe -Command "Get-Content C:\src\borges-android\tray\tray.ps1"') $false 'processo: -Command que só lê o arquivo fica de fora'
    Assert-Same (Test-TrayCommandLine '') $false 'processo: sem linha de comando'

    # --- adb

    $devices = @(
        'List of devices attached'
        '192.0.2.12:34985    device product:xmtest model:2201117TG device:xmtest transport_id:19'
        '192.0.2.9:42155     device product:a54x model:SM_A546E device:a54x transport_id:18'
        'R5CT11111111        device usb:1-4 product:a54x model:SM_A546E device:a54x transport_id:2'
        'XM0TEST00001        unauthorized usb:1-3 transport_id:5'
        'adb-R5CT11111111-AbCdEf._adb-tls-connect._tcp device product:a54x model:SM_A546E device:a54x transport_id:7'
        ''
    ) -join "`r`n"
    $links = @(ConvertFrom-AdbDevices $devices)
    Assert-Same $links.Count 5 'adb devices: cinco ligações'
    Assert-Same @($links.State) @('device', 'device', 'device', 'unauthorized', 'device') 'adb devices: estados'
    Assert-Same @($links.Kind) @('wifi', 'wifi', 'usb', 'usb', 'wifi') 'adb devices: cabo ou Wi-Fi'
    Assert-Same @($links | ForEach-Object { [string]$_.Serial }) @('', '', 'R5CT11111111', 'XM0TEST00001', 'R5CT11111111') 'adb devices: serial quando o id traz'
    Assert-Same $links[1].Model 'SM_A546E' 'adb devices: modelo'
    Assert-Same @(ConvertFrom-AdbDevices "* daemon not running; starting now at tcp:5037`n* daemon started successfully`nList of devices attached`n").Count 0 'adb devices: avisos do servidor do adb não viram celular'

    $mdns = @(
        'List of discovered mdns services'
        "adb-XM0TEST00001-yrBNA6`t_adb-tls-connect._tcp`t192.0.2.12:34985"
        "adb-R5CT11111111-AbCdEf`t_adb-tls-connect._tcp`t192.0.2.9:42155"
        "adb-R5CT22222222-Qw12Er`t_adb-tls-connect._tcp`t192.0.2.20:40001"
        "adb-R5CT22222222-Qw12Er`t_adb-tls-pairing._tcp`t192.0.2.20:37000"
    ) -join "`n"
    $services = @(ConvertFrom-AdbMdns $mdns)
    Assert-Same @($services.Serial) @('XM0TEST00001', 'R5CT11111111', 'R5CT22222222', 'R5CT22222222') 'mdns: serial do nome do serviço'

    # The Galaxy by cable and by Wi-Fi, the Xiaomi by Wi-Fi. A third phone announces itself on mDNS but is not in
    # config.json.
    $known = (Read-TrayConfig (New-TestFile 'celulares\config.json' '{ "phones": [ { "serial": "R5CT11111111", "name": "Galaxy A54" }, { "serial": "XM0TEST00001", "name": "Xiaomi de testes" } ] }')).Known
    $wifiOnly = @(ConvertFrom-AdbDevices (($devices -split "`r`n")[0..3] -join "`n"))
    $wifiOnly[0].Serial = 'XM0TEST00001'
    $wifiOnly[1].Serial = 'R5CT11111111'
    $phones = @(Group-Phones $wifiOnly $services $known)
    Assert-Same @($phones.Name) @('Galaxy A54', 'Xiaomi de testes') 'agrupar: um item por celular, na ordem do config.json, sem o de fora dele'
    Assert-Same $phones[0].Link 'USB' 'agrupar: USB antes de Wi-Fi'
    Assert-Same $phones[0].Id 'R5CT11111111' 'agrupar: o id em uso é o do cabo'
    Assert-Same $phones[1].Id '192.0.2.12:34985' 'agrupar: o Xiaomi pelo Wi-Fi'
    Assert-Same ($phones[0].Ids -contains '192.0.2.9:42155') $true 'agrupar: o Galaxy guarda o id do Wi-Fi também'
    Assert-Same @($phones[1].Ids) @('XM0TEST00001', '192.0.2.12:34985', 'adb-XM0TEST00001-yrBNA6._adb-tls-connect._tcp') 'agrupar: ids do Xiaomi sem lixo'
    $xiaomiAway = @(Group-Phones @($wifiOnly[1], $wifiOnly[2]) $services $known)
    Assert-Same @($xiaomiAway.State) @('device', 'wifi-available') 'agrupar: celular do config.json só anunciado no mDNS fica wifi-available'
    Assert-Same $xiaomiAway[1].Address '192.0.2.12:34985' 'agrupar: endereço para reconectar o Xiaomi'
    $unknown = @(Group-Phones @([pscustomobject]@{ Id = 'ZY22ABC'; State = 'device'; Kind = 'usb'; Serial = 'ZY22ABC'; Model = 'moto_g84'; TransportId = '9' }) @() $known)
    Assert-Same $unknown[0].Name 'moto-g84' 'agrupar: celular de fora do config.json usa o modelo'
    $noConfig = @(Group-Phones $wifiOnly $services ([ordered]@{}))
    Assert-Same @($noConfig.Name) @('2201117TG', 'SM-A546E') 'agrupar: sem config.json, pelo modelo, em ordem alfabética e sem os só anunciados'

    # --- scrcpy windows

    $galaxyLine = '"C:\Users\voce\.borges-android\tools\scrcpy\scrcpy.exe" --serial=192.0.2.9:42155 --port=27183:27192 --window-title="Galaxy A54" --no-audio --window-x=2929'
    $t = Get-ScrcpyTargets $galaxyLine
    Assert-Same @($t.Ids) @('192.0.2.9:42155') 'linha do scrcpy: --serial='
    Assert-Same $t.Title 'Galaxy A54' 'linha do scrcpy: título entre aspas'
    $t = Get-ScrcpyTargets 'scrcpy.exe -s R5CT11111111 --window-title "Xiaomi de testes"'
    Assert-Same @($t.Ids, $t.Title) @(@('R5CT11111111'), 'Xiaomi de testes') 'linha do scrcpy: -s e --window-title separados'
    Assert-Same @((Get-ScrcpyTargets 'scrcpy.exe -sR5CT11111111 --no-audio').Ids) @('R5CT11111111') 'linha do scrcpy: -sSERIAL'
    Assert-Same @((Get-ScrcpyTargets 'scrcpy.exe --window-title=SM-A546E').Ids).Count 0 'linha do scrcpy: sem ids'

    $map = @{ '192.0.2.12:34985' = 'XM0TEST00001' }
    Assert-Same (Resolve-WindowSerial 'scrcpy.exe --serial=192.0.2.12:34985 --window-title="Xiaomi de testes"' $map $known) 'XM0TEST00001' 'serial da janela: ip:porta da última leitura'
    Assert-Same (Resolve-WindowSerial 'scrcpy.exe --serial=adb-R5CT11111111-AbCdEf._adb-tls-connect._tcp' @{} $known) 'R5CT11111111' 'serial da janela: nome do mDNS'
    Assert-Same (Resolve-WindowSerial 'scrcpy.exe --serial=192.0.2.50:5555 --window-title="Galaxy A54"' @{} $known) 'R5CT11111111' 'serial da janela: ip desconhecido, pelo nome do config.json no título'
    Assert-Same (Resolve-WindowSerial 'scrcpy.exe --serial=192.0.2.50:5555 --window-title="Galaxy A54"' @{} ([ordered]@{})) $null 'serial da janela: sem config.json, o título não basta'
    Assert-Same (Resolve-WindowSerial 'scrcpy.exe --serial=192.0.2.50:5555' @{} $known) $null 'serial da janela: sem como saber'
    $recording = 'C:\Users\voce\.borges-android\tools\scrcpy\scrcpy.exe --serial=192.0.2.9:42155 --no-window --no-audio --no-control --record=C:/Users/voce/Videos/demo.mp4 --time-limit=48'
    Assert-Same (Test-NoScreenScrcpy $recording) $true 'sem tela: gravação com --no-window'
    Assert-Same (Test-NoScreenScrcpy 'scrcpy.exe --serial=R5CT11111111 --otg') $true 'sem tela: --otg'
    Assert-Same (Test-NoScreenScrcpy 'scrcpy.exe --serial=R5CT11111111 --no-video-playback') $true 'sem tela: só o áudio'
    Assert-Same (Test-NoScreenScrcpy 'scrcpy.exe --serial=R5CT11111111 -n') $false 'com tela: -n é --no-control'
    Assert-Same (Test-NoScreenScrcpy "$galaxyLine --record=C:/Users/voce/Videos/demo.mp4") $false 'com tela: janela que também grava'
    Assert-Same (Test-NoScreenScrcpy $galaxyLine) $false 'com tela: a janela do Galaxy'
    Assert-Same (Resolve-WindowSerial $recording $map $known) $null 'gravação: não marca o Galaxy como aberto'

    # --- node server.mjs mirror

    $m = ConvertFrom-MirrorOutput "[borges-android] scrcpy: abri a janela`n{""status"":""abriu"",""pid"":4242,""title"":""Galaxy A54"",""serial"":""R5CT11111111"",""id"":""192.0.2.9:42155""}`n"
    Assert-Same @($m.status, $m.pid) @('abriu', 4242) 'mirror: lê a linha JSON'
    Assert-Same (ConvertFrom-MirrorOutput 'node:internal/modules/cjs/loader:1228 throw err;') $null 'mirror: saída sem JSON'
    $err = [pscustomobject]@{ status = 'erro'; error = '[sem-celular] Nenhum celular "Xiaomi" no adb. Conectados: Galaxy A54 SM-A546E (R5CT11111111) [device]. Confira o cabo USB e, no celular, Opções do desenvolvedor > Depuração USB (ou Depuração sem fio, na mesma rede do PC). Avise o usuário em vez de tentar outra ferramenta.' }
    Assert-Same (Get-MirrorError $err 'X' $Scratch) 'o celular não está no adb, nem pelo cabo nem pelo Wi-Fi' 'mirror: celular fora do adb'
    $err = [pscustomobject]@{ status = 'erro'; error = '[sem-celular] Xiaomi de testes 2201117TG (XM0TEST00001) está "offline" no adb. Reconecte o cabo ou ligue de novo a Depuração sem fio. Avise o usuário em vez de tentar outra ferramenta.' }
    Assert-Same (Get-MirrorError $err 'X' $Scratch) 'o adb vê o celular como "offline": reconecte o cabo ou ligue de novo a Depuração sem fio' 'mirror: celular offline'
    $err = [pscustomobject]@{ status = 'erro'; error = '[nao-autorizado] Xiaomi de testes (XM0TEST00001) pede autorização: o dono do celular precisa tocar em "Permitir" no aviso de depuração que aparece nele.' }
    Assert-Same (Get-MirrorError $err 'X' $Scratch) 'toque em "Permitir" no aviso de depuração do celular' 'mirror: falta autorizar'
    $err = [pscustomobject]@{ status = 'erro'; error = '[outro-erro] O adb caiu no meio. Avise o usuário em vez de tentar outra ferramenta.' }
    Assert-Same (Get-MirrorError $err 'X' $Scratch) 'O adb caiu no meio.' 'mirror: outro erro sem a etiqueta e sem o recado para o agente'
    Assert-Same (Get-MirrorError ([pscustomobject]@{ status = 'outra-chamada-abrindo' }) 'X' $Scratch) 'outra sessão está abrindo a janela desse celular agora; tente de novo em alguns segundos' 'mirror: outra chamada abrindo'
    $mirrorHome = Join-Path $Scratch 'espelho'
    $log = New-TestFile 'espelho\logs\scrcpy-XM0TEST00001_5555.log' "scrcpy 3.3.4 <https://github.com/Genymobile/scrcpy>`nINFO: ADB device found:`nERROR: Could not connect to the device`n"
    Assert-Same (Get-MirrorLogPath 'XM0TEST00001:5555' $mirrorHome) $log 'mirror: log do scrcpy em logs\ da pasta, com o serial limpo'
    Assert-Same (Get-MirrorError ([pscustomobject]@{ status = 'nao-abriu' }) 'XM0TEST00001:5555' $mirrorHome) 'o scrcpy não abriu: Could not connect to the device' 'mirror: motivo no log do scrcpy'
    Assert-Same (Get-ScrcpyLogError (Join-Path $Scratch 'nada.log')) 'o scrcpy fechou sem dizer por quê' 'mirror: sem log do scrcpy'

    # --- The menu

    $plan = @(Get-MenuPlan $phones @('R5CT11111111') @() '' '' $true)
    Assert-Same @($plan.Text) @('Telas dos celulares', '-', 'Galaxy A54 (USB)', 'Xiaomi de testes (Wi-Fi)', '-', 'Abrir todos', '-', 'Iniciar com o Windows', 'Sair') 'menu: um item por celular, depois as ações'
    Assert-Same @($plan[2].Action, $plan[2].Tag, $plan[2].Checked, $plan[3].Checked) @('phone', 'R5CT11111111', $true, $false) 'menu: marcado quando a janela está aberta'
    Assert-Same @($plan[5].Enabled, $plan[7].Checked, $plan[8].Action) @($true, $true, 'quit') 'menu: Abrir todos, Iniciar com o Windows e Sair'
    $plan = @(Get-MenuPlan $xiaomiAway @() @('R5CT11111111') '' 'config.json inválido (x); usando o padrão.' $false)
    Assert-Same @($plan.Text[2..4]) @('config.json com erro; veja logs\tray.log', ('Galaxy A54: abrindo' + [char]0x2026), 'Xiaomi de testes (Wi-Fi, reconectar)') 'menu: erro no config.json, celular abrindo e Wi-Fi a reconectar'
    Assert-Same @($plan[3].Enabled, $plan[4].Enabled, $plan[6].Enabled) @($false, $true, $true) 'menu: abrindo fica cinza; reconectar pode clicar'
    $locked = [pscustomobject]@{ Serial = 'XM0TEST00001'; Name = 'Xiaomi de testes'; State = 'unauthorized'; Link = 'USB'; Address = '' }
    $plan = @(Get-MenuPlan @($locked) @() @() '' '' $false)
    Assert-Same @($plan[2].Text, $plan[2].Enabled, $plan[4].Enabled) @('Xiaomi de testes: toque em Permitir no celular', $false, $false) 'menu: falta autorizar; Abrir todos fica cinza'
    $plan = @(Get-MenuPlan @() @() @() '' '' $false)
    Assert-Same @($plan[2].Text, $plan[2].Enabled, $plan[4].Enabled) @('Nenhum celular no adb (cabo USB ou Depuração sem fio)', $false, $false) 'menu: nenhum celular'
    $plan = @(Get-MenuPlan @() @() @() 'não consegui rodar o adb (adb): O sistema não pode encontrar o arquivo especificado' '' $false)
    Assert-Same @($plan.Text[2..3]) @(('adb: não consegui rodar o adb (adb): O sistema não pode encontrar o arquivo especifi' + [char]0x2026), '-') 'menu: erro do adb, cortado, sem "nenhum celular"'

    # --- state\tray.json

    $statePath = Join-Path $Scratch 'state\tray.json'
    [void][IO.Directory]::CreateDirectory((Split-Path $statePath))
    Save-TrayState $statePath @{ 'R5CT11111111' = @{ X = -1084; Y = 74; W = 421; H = 942; At = [long]1796364321132 } } $true
    $raw = [IO.File]::ReadAllText($statePath) | ConvertFrom-Json
    $p = $raw.placements.R5CT11111111
    Assert-Same @($p.X, $p.Y, $p.W, $p.H, $p.At) @(-1084, 74, 421, 942, 1796364321132) 'estado: placements no formato que o servidor lê'
    Assert-Same @($p.X.GetType().Name, $p.At.GetType().Name) @('Int32', 'Int64') 'estado: números, não texto'
    Assert-Same $raw.shortcutPending $true 'estado: atalho pendente guardado'
    Assert-Same ([IO.File]::ReadAllBytes($statePath)[0]) ([byte][char]'{') 'estado: UTF-8 sem BOM'
    $back = Read-TrayState $statePath
    Assert-Same @($back.Placements['R5CT11111111'].W, $back.Placements['R5CT11111111'].At, $back.ShortcutPending, $back.Error) @(421, 1796364321132, $true, '') 'estado: lido de volta'
    Save-TrayState $statePath $back.Placements $false
    Assert-Same @(([IO.File]::ReadAllText($statePath) | ConvertFrom-Json).PSObject.Properties.Name) @('placements') 'estado: sem atalho pendente, só placements'
    Assert-Same (Test-Path -LiteralPath "$statePath.tmp") $false 'estado: sem arquivo temporário sobrando'
    $mixed = Read-TrayState (New-TestFile 'misto\tray.json' '{ "placements": { "R5CT11111111": { "X": 1, "Y": 2, "W": 300, "H": 600, "At": 5 }, "XM0TEST00001": { "X": "esquerda" } } }')
    Assert-Same @(@($mixed.Placements.Keys), $mixed.Error) @(@('R5CT11111111'), '') 'estado: entrada quebrada sai, as outras ficam'
    $bad = Read-TrayState (New-TestFile 'ruim\tray.json' '{ "placements": ')
    Assert-Same @($bad.Placements.Count, [bool]$bad.Error) @(0, $true) 'estado: arquivo quebrado não derruba o ícone'
    $none = Read-TrayState (Join-Path $Scratch 'nada\tray.json')
    Assert-Same @($none.Placements.Count, $none.ShortcutPending, $none.Error) @(0, $false, '') 'estado: sem arquivo'

    # --- The icon

    Add-Type -AssemblyName System.Drawing
    $drawn = Join-Path $Scratch 'desenhado.ico'
    Save-PhoneIcon $drawn
    $icon = New-Object System.Drawing.Icon($drawn, 16, 16)
    Assert-Same @($icon.Width, $icon.Height) @(16, 16) 'ícone: desenhado de novo, abre em 16 px'
    $icon.Dispose()
    $icon = New-Object System.Drawing.Icon((Join-Path $PSScriptRoot 'phone.ico'), 32, 32)
    Assert-Same @($icon.Width, $icon.Height) @(32, 32) 'ícone: phone.ico abre em 32 px'
    $icon.Dispose()

    # --- The files: syntax, the commands they call, Win.cs and the encoding

    $defined = @{}
    $asts = @{}
    foreach ($file in Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1') {
        $tokens = $null
        $errors = $null
        $asts[$file.Name] = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
        Assert-Same @($errors | ForEach-Object { "linha $($_.Extent.StartLineNumber): $($_.Message)" }) @() "sintaxe: $($file.Name)"
        $asts[$file.Name].FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | ForEach-Object { $defined[$_.Name] = $true }
    }
    foreach ($name in 'phones.ps1', 'tray.ps1', 'install-tray.ps1') {
        $called = @($asts[$name].FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true) | ForEach-Object { $_.GetCommandName() } | Where-Object { $_ } | Select-Object -Unique)
        $unknownCommands = @($called | Where-Object { -not $defined.ContainsKey($_) -and -not (Get-Command $_ -ErrorAction SilentlyContinue) })
        Assert-Same $unknownCommands @() "comandos: $name só chama o que existe"
    }
    $win = Invoke-ChildPowerShell (@'
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -Path '{0}'
$names = @([BorgesAndroid.Tray.Win].GetMethods() | ForEach-Object {{ $_.Name }})
$wanted = 'MainWindow', 'ClientArea', 'Bring', 'SetProcessDPIAware', 'AllowSetForegroundWindow'
$missing = @($wanted | Where-Object {{ $names -notcontains $_ }})
if ($missing.Count) {{ "faltam: $missing"; exit 3 }}
'compilou'
'@ -f ((Join-Path $PSScriptRoot 'Win.cs') -replace "'", "''"))
    Assert-Same @($win.Code, $win.Out) @(0, 'compilou') "Win.cs: compila num powershell à parte, com os métodos que o ícone usa$(if ($win.Code) { "`n       $($win.Err)" })"
    foreach ($file in Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object { '.ps1', '.cs', '.md' -contains $_.Extension }) {
        $bytes = [IO.File]::ReadAllBytes($file.FullName)
        $bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
        $want = $file.Extension -ne '.md'
        Assert-Same $bom $want "codificação: $($file.Name) $(if ($want) { 'com' } else { 'sem' }) BOM"
    }
} finally {
    Remove-Item -LiteralPath $Scratch -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failed) { "`n$($script:failed) teste(s) falharam"; exit 1 }
"`ntodos os testes passaram"
