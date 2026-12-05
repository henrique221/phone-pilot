# drag

Quando você solta fotos ou vídeos na janela que mostra a tela de um celular (o scrcpy), ele copia os arquivos para a pasta Download do aparelho com a data antiga que eles tinham no PC. Eles vão parar no fim da galeria e do seletor de fotos dos apps. O `drag.exe` põe a data de agora nesses arquivos, e eles aparecem primeiro.

## Como funciona

A cada 2 s, o programa procura as janelas do scrcpy, abertas pelo ícone da bandeja, por um agente ou à mão. Em cada janela à vista, ele vê se a pasta de envio do celular mudou: a Download, ou a do `--push-target` do scrcpy. Se mudou, espera acabar todo `adb push` que roda no PC, por no máximo 30 min. Depois põe a data de agora no que chegou ali na última hora sem data ou com data antiga. Para isso, faz um `touch` e avisa o Android do arquivo novo.

O arrastar do scrcpy é um `adb push` simples, que mantém a data do arquivo no PC. O Samsung registra esse arquivo sem data, e o Xiaomi com a data antiga. Nos dois, ele fica perdido no fim da galeria.

Janela minimizada ou em outra área de trabalho fica de fora, porque ali não dá para soltar nada. Tela cheia conta. Um arquivo com o nome de outro que já está na pasta substitui o antigo: é assim que o scrcpy copia.

O programa só lê o celular pelo adb, sem tocar na tela, então não atrapalha um agente que esteja usando o aparelho. Funciona igual pelo cabo e pelo Wi-Fi, e não instala nada no celular. Para levar fotos do celular para o PC, peça ao agente (`pull_media`).

## Qual adb

O mesmo do resto do borges-android, nesta ordem: a variável `BORGES_ADB`; o `adb` do `config.json`, se esse arquivo existir; `tools\platform-tools\adb.exe` na pasta de instalação; o `adb` do `PATH`. Um adb de outra versão, como a cópia mais velha que alguns apps de câmera e de tela virtual trazem, derruba o servidor do adb que os outros programas usam.

O `config.json` é o da pasta de instalação, ou o da variável `BORGES_ANDROID_CONFIG`. O programa lê o arquivo de novo a cada janela nova, então uma mudança vale sem reabrir nada.

## Abrir e fechar

A tarefa `borges-android arrastar` do Agendador de Tarefas abre o programa 15 s depois que você entra no Windows. Ele não tem janela. O que ele faz fica em `logs\drag.log`, na pasta de instalação. Quando passa de 1 MB, o log vai para `drag.log.1` e começa de novo.

Instalar ou atualizar, e abrir agora:

    powershell -NoProfile -ExecutionPolicy Bypass -File drag\install-drag.ps1 [-HomeDir <pasta>] [-Exe <drag.exe>] [-NoStart]

Desligar (fecha o programa e tira a tarefa; os arquivos ficam):

    powershell -NoProfile -ExecutionPolicy Bypass -File drag\install-drag.ps1 [-HomeDir <pasta>] -Remove

`-HomeDir` é a pasta de instalação. O padrão é a variável `BORGES_ANDROID_HOME`, senão `%USERPROFILE%\.borges-android`. Sem `-Exe`, o script compila o `drag.exe` em `app\drag\bin` quando ele falta ou quando o código é mais novo. Com `-Exe`, copia esse arquivo. A cópia aberta só fecha quando a nova está pronta, então uma compilação que falha não deixa você sem o programa. `-NoStart` não abre o programa agora: a tarefa abre no próximo logon.

Fechar o programa sem tirar a tarefa, no PowerShell:

    [Threading.EventWaitHandle]::OpenExisting('Local\BorgesAndroid.Drag.Exit').Set()

## Linha de comando

    drag.exe [--home <pasta>] [--serial <id do adb>] [--folder <pasta no celular>]

`--home` é a pasta de instalação, com o mesmo padrão do `-HomeDir`. A tarefa sempre passa `--home`. Uma opção errada vai para o log, e o programa sai com código 2.

`--serial` e `--folder` abrem uma cópia de teste ao lado da normal. Ela só olha as janelas desse celular e só essa pasta, no lugar da pasta de envio do scrcpy. `--pasta` é o nome antigo de `--folder` e continua valendo. A cópia de teste grava em `logs\drag-test.log` e tem nomes próprios no Windows (`Local\BorgesAndroid.Drag.Test` e `Local\BorgesAndroid.Drag.Test.Exit`), então não trava nem fecha a normal. Para fechá-la:

    [Threading.EventWaitHandle]::OpenExisting('Local\BorgesAndroid.Drag.Test.Exit').Set()

## Compilar

Não precisa do Visual Studio. O `build.ps1` usa o compilador C# do Visual Studio Build Tools quando ele está instalado. Se não estiver, usa o que vem com o Windows no .NET Framework 4 (`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), que só entende C# 5. Por isso o código fica em C# 5, e o script passa `/langversion:5` aos dois.

    powershell -NoProfile -ExecutionPolicy Bypass -File drag\build.ps1 [-Out <pasta>] [-Tests] [-Csc <csc.exe>]

`-Out` muda a pasta do `drag.exe`, que por padrão é `drag\bin`. `-Tests` compila também os testes em `drag\tests\bin`. `-Csc` escolhe o compilador, por exemplo o do .NET Framework, para conferir que uma mudança ainda compila em C# 5.

## Testes

    powershell -NoProfile -ExecutionPolicy Bypass -File drag\build.ps1 -Tests; drag\tests\bin\unit.exe

O `unit.exe` não usa celular, adb nem arquivos.

O `e2e.exe <id do adb>` precisa de um celular no adb e do ffmpeg no `PATH`. Ele usa só a pasta `/sdcard/DCIM/borges-android-teste/` do celular e apaga essa pasta no fim. Manda para lá alguns arquivos pequenos e um de 20 MB. O adb é o mesmo que o `drag.exe` usaria sem `--home`.

## Arquivos

| Arquivo | O que é |
|---|---|
| `src\Program.cs` | início: uma cópia só por sessão (trava `Local\BorgesAndroid.Drag`), e o evento `Local\BorgesAndroid.Drag.Exit`, que a fecha |
| `src\Options.cs` | a linha de comando e os nomes no Windows |
| `src\Layout.cs` | a pasta de instalação, o `config.json`, o log e qual adb usar |
| `src\Watcher.cs` | acha as janelas do scrcpy e, a cada 2 s, olha a pasta de envio das que estão à vista |
| `src\Loop.cs` | o laço de 2 s: um erro numa volta vai para o log e a próxima volta roda mesmo assim, porque nada reabre o programa antes do próximo logon |
| `src\DropDates.cs` | o acerto de data de uma janela, e se há um `adb push` rodando no PC |
| `src\Phone.cs`, `src\Adb.cs` | o que ele faz no celular, pelo adb |
| `src\Media.cs` | comandos do MediaStore e caminhos |
| `src\Scrcpy.cs` | lê a linha de comando do scrcpy (`--serial`, `--push-target`) e a do adb |
| `src\Native.cs` | chamadas do Windows: achar a janela do scrcpy e saber se ela está à vista |
| `src\app.manifest` | manifesto do `drag.exe` |
| `build.ps1` | compila |
| `install-drag.ps1` | instala, atualiza ou remove |
| `tests\Unit.cs` | testes sem celular |
| `tests\E2E.cs` | testes num celular de verdade |
