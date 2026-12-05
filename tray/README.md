# Ícone na bandeja

Um ícone na bandeja do Windows que mostra a tela de cada celular numa janela do scrcpy. Serve para o celular ligado no adb pelo cabo USB ou pelo Wi-Fi. Fechou a janela? Ela volta por aqui.

## O menu

O ícone é um celular de tela verde. Ele fica em "Mostrar ícones ocultos", a setinha `^` ao lado do relógio. Para deixar sempre à vista, arraste o ícone de lá para a barra de tarefas.

Clique nele, com o botão esquerdo ou o direito, e o menu aparece. Cada celular tem um item, com o jeito como ele está ligado (USB ou Wi-Fi). Item marcado quer dizer que a janela já está aberta, e o clique traz a janela para a frente. Sem marca, o clique abre a janela.

Alguns itens avisam alguma coisa:

| No menu | O que quer dizer |
|---|---|
| `(Wi-Fi, reconectar)` | O celular só anuncia a Depuração sem fio na rede. O clique conecta e abre. |
| `toque em Permitir no celular` | Falta autorizar a depuração no aparelho. |
| `abrindo…` | A janela desse celular está abrindo. |
| `config.json com erro` | O arquivo está quebrado. O ícone usa o padrão até você consertar. |

Depois vêm "Abrir todos", "Iniciar com o Windows" e "Sair". Marcado, "Iniciar com o Windows" abre o ícone sozinho quando você entra no Windows.

A janela nova abre onde você deixou a última daquele celular, no mesmo monitor e do mesmo tamanho. Com o mouse em cima do ícone, aparece quantas telas estão abertas.

## Abrir e fechar

O ícone abre sozinho 10 s depois que você entra no Windows, pela tarefa "borges-android bandeja" do Agendador de Tarefas. Para abrir na mão, use o menu Iniciar: "Celulares (borges-android)". Se o ícone já estiver aberto, isso só mostra o menu dele.

Para fechar, use "Sair". As janelas dos celulares continuam abertas. Para o ícone não abrir mais ao entrar no Windows, desmarque "Iniciar com o Windows".

Não use `Stop-ScheduledTask` para fechar. Ele derruba só o conhost, e o ícone continua aberto.

O instalador do borges-android chama o `install-tray.ps1`. Dá para rodar direto no PowerShell:

```powershell
.\install-tray.ps1             # instala ou atualiza, e abre o ícone
.\install-tray.ps1 -NoStart    # instala ou atualiza, sem abrir agora
.\install-tray.ps1 -Remove     # fecha o ícone e tira a tarefa e o atalho
```

Todos aceitam `-HomeDir <pasta>`, a pasta de instalação. Sem ele, vale a variável `BORGES_ANDROID_HOME` e depois `%USERPROFILE%\.borges-android`. A tarefa roda `<pasta>\app\tray\tray.ps1`, então essa cópia precisa existir antes. Instalar de novo fecha o ícone aberto e abre a versão nova.

O `-Node <caminho do node.exe>` diz qual Node roda o servidor. Sem ele, o ícone procura o `node.exe` no PATH cada vez que abre. O `tray.ps1` aceita os mesmos `-HomeDir` e `-Node`.

## Como ele acha os celulares e os nomes

O ícone pergunta ao adb: `adb devices -l` e `adb mdns services`. O cabo e o Wi-Fi do mesmo aparelho viram um item só.

O adb é o mesmo do servidor, escolhido na mesma ordem: a variável `BORGES_ADB`, o `adb` do `config.json` (se o arquivo existir), o `tools\platform-tools\adb.exe` da pasta de instalação e, por último, o do PATH. Um adb só para tudo importa, porque um adb de outra versão derruba o servidor do adb que está rodando, e as conexões com os celulares caem junto.

Os nomes vêm de `phones[]` no `config.json`, na ordem do arquivo. Um celular de fora da lista aparece com o nome do modelo. Um celular da lista que só anuncia a Depuração sem fio na rede também entra no menu, para reconectar.

O ícone lê o `config.json` de novo a cada vez que o menu abre, então um nome trocado à mão aparece no clique seguinte. Arquivo faltando ou quebrado não para o ícone: ele usa o padrão e anota o motivo em `logs\tray.log`.

Quem abre a janela é o servidor do borges-android, com `node ..\server\server.mjs mirror <serial>`. É o mesmo código que abre a janela quando um agente mexe no celular, com o mesmo título, a mesma faixa de portas e uma trava por celular. Assim o ícone e um agente nunca abrem duas janelas para o mesmo aparelho.

O ícone conta qualquer janela do scrcpy, aberta por ele, por um agente ou por você. Ele reconhece o celular pelo `--serial` ou pelo título. Um scrcpy que não mostra a tela (gravação com `--no-window`, só o áudio ou `--otg`) não conta, a mesma regra do servidor.

A cada 2 s, o ícone anota onde está cada janela em `state\tray.json`. O servidor lê esse arquivo e reabre a janela no último lugar em que ela foi vista.

## Arquivos

| Arquivo | O que é |
|---|---|
| `tray.ps1` | O ícone, em PowerShell e WinForms. Precisa do Windows PowerShell 5.1 |
| `phones.ps1` | Funções: `config.json`, adb, janelas, `mirror`, tarefa do Agendador, atalho e o desenho do ícone |
| `Win.cs` | Chamadas do Windows: a janela de um processo, a posição dela, trazer para a frente |
| `install-tray.ps1` | Instala, atualiza ou remove |
| `tests.ps1` | Testes: `powershell -NoProfile -ExecutionPolicy Bypass -File tray\tests.ps1` |
| `phone.ico` | O ícone. Se ele sumir, o `tray.ps1` desenha de novo |

Na pasta de instalação:

| Arquivo | O que é |
|---|---|
| `state\tray.json` | Onde ficou a janela de cada celular: a área em pixels físicos (`X`, `Y`, `W`, `H`) e `At`, a hora em ms desde 1970 em que o ícone viu a janela ali. O servidor lê este arquivo em `trayPlace()`, no `server/lib/mirror.mjs`. Mudou o formato, mude lá também |
| `logs\tray.log` | O que o ícone fez |
| `logs\scrcpy-<serial>.log` | O que o scrcpy aberto pelo servidor escreveu |

## Quando dá errado

Balão "Não abri a tela do ...": o motivo vem no balão. Os detalhes ficam em `logs\tray.log`.

Celular fora do menu: confira o cabo e a Depuração USB, ou a Depuração sem fio na mesma rede do PC.

O ícone roda pelo Agendador, e não por uma sessão do Claude. Um programa aberto pelo app do Claude grava o AppData numa pasta virtual, que o Explorer e o menu Iniciar não veem. Por isso, quando o `install-tray.ps1` roda pelo app do Claude, quem cria o atalho no menu Iniciar é o próprio ícone, na primeira vez que a tarefa abre ele.
