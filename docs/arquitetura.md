# Como o borges-android funciona por dentro

Este documento é para quem quer entender ou mudar o código. Para instalar, leia [instalacao.md](instalacao.md).

O borges-android deixa um agente do Claude Code ver e usar um celular Android ligado ao PC. Ele faz isso pelo adb, a ferramenta de depuração do próprio Android. Funciona pelo cabo USB ou pelo Wi-Fi e não mexe no mouse nem no teclado do PC. A parte do PC roda só no Windows, por enquanto.

## As peças

| Pasta no repositório | O que faz | Como roda |
|---|---|---|
| `server/` | Servidor MCP que tira print, lê a tela, toca, digita e passa arquivos | O Claude Code abre `node server\server.mjs` |
| `server/cursor/` | A seta roxa que mostra no celular onde o agente vai tocar | Programa Java que o servidor manda para o celular |
| `tray/` | Ícone na bandeja do Windows que abre a tela de cada celular numa janela | Tarefa do Agendador, ao entrar no Windows |
| `drag/` | Põe a data de agora nas fotos soltas na janela do celular, para elas aparecerem primeiro na galeria | Tarefa do Agendador, ao entrar no Windows |
| `poster/` | Posta nas redes sociais pelo app do celular: guias por rede e um robô que posta uma fila | O servidor lê os guias; o robô é uma tarefa do Agendador |
| `skill/` | Instruções para o agente usar tudo isso | Copiada para `%USERPROFILE%\.claude\skills\borges-android` |
| `install.ps1`, `installer/` | Instala, atualiza, adiciona celular e desinstala | PowerShell |

A janela que mostra a tela do celular é o [scrcpy](https://github.com/Genymobile/scrcpy). O instalador baixa o scrcpy e o adb (Android SDK Platform-Tools, do Google). Nenhum dos dois vai dentro do repositório.

## Pasta de instalação

Tudo fica em `%USERPROFILE%\.borges-android`. A variável `BORGES_ANDROID_HOME` troca a pasta. O instalador não usa o `AppData` porque, no Windows, um programa aberto pelo app do Claude grava o `AppData` numa pasta virtual que os outros programas não veem.

```
.borges-android\
  config.json            configuração de tudo (abaixo)
  app\server\            cópia de server\ do repositório
  app\poster\            cópia de poster\
  app\tray\              cópia de tray\
  app\drag\bin\drag.exe  compilado na instalação
  app\skill\SKILL.md
  tools\platform-tools\adb.exe
  tools\scrcpy\scrcpy.exe
  recipes\               guias de postagem que você escreveu ou mudou (vencem os de app\poster\recipes)
  state\                 arquivos que as peças dividem entre si
  logs\                  registro de cada peça
  posts\queue\           posts esperando o robô
  posts\done\            posts publicados
  posts\failed\          posts que falharam depois de todas as tentativas
```

`app\` é substituída a cada atualização. O que é seu fica fora dela: `config.json`, `recipes\`, `posts\`.

Dentro de `app\`, `server`, `poster`, `tray` e `drag` ficam lado a lado como no repositório. Por isso o mesmo caminho relativo funciona nos dois lugares: o servidor acha os guias em `..\poster\recipes` e o ícone acha o servidor em `..\server\server.mjs`.

## config.json

O instalador escreve o arquivo. Dá para mudar à mão: o servidor relê o arquivo quando ele muda, e o ícone e o robô leem a cada vez. Exemplo completo em [config/config.example.json](../config/config.example.json). `server/lib/config.mjs` é a referência: lê o arquivo, completa o que falta com o padrão e nunca para por causa de um arquivo quebrado (o `status` avisa).

| Chave | Padrão | O que é |
|---|---|---|
| `adb`, `scrcpy`, `ffmpeg` | vazio | Caminho do programa. Vazio: a cópia em `tools\` (para o ffmpeg, a do winget), senão o `PATH` |
| `phones[]` | vazio | Os celulares configurados (abaixo) |
| `mirror.enabled` | `true` | Abrir a janela do scrcpy quando um agente usa o celular |
| `pointer.enabled` | `true` | Mostrar a seta do agente no celular |
| `media.pullFolder` | vazio | Onde `pull_media` grava. Vazio: `Downloads\Celulares\<nome do celular>` |
| `media.album` | `Claude` | O álbum da galeria onde `push_media` põe as fotos que o agente vai anexar |
| `posting.throughPhone` | `true` | Posts nas redes saem pelo app do celular |
| `posting.needsApproval` | `true` | Num post pedido na conversa, o agente espera o seu OK antes do botão final |
| `posting.phone` | vazio | Nome do celular que posta. Vazio: o padrão |
| `posting.fallbackPhones[]` | vazio | Celulares para tentar quando o principal não responde |
| `posting.networks.<rede>` | ver abaixo | Cada rede: `enabled`, `account`, `package`, `shareActivity`, `asciiCaptionOnly`, `recipe` |
| `posting.scheduler` | desligado | O robô que posta a fila (abaixo) |

Cada celular em `phones[]`:

| Chave | Exemplo | O que é |
|---|---|---|
| `serial` | `R5CT1234ABCD` | O serial do aparelho (`getprop ro.serialno`), igual ao do cabo USB |
| `name` | `Galaxy A54` | Nome curto. Vira o título da janela e o `device` das ferramentas |
| `model`, `manufacturer`, `android` | `SM-A546E`, `samsung`, `15` | Lidos na instalação; só informação |
| `ports` | `27183:27192` | Portas do scrcpy deste celular, diferentes das dos outros |
| `default` | `true` | O celular que as ferramentas usam quando ninguém diz qual. Um só |
| `use` | `Testes` | Texto livre que o agente lê: para que serve este celular |

Sem nenhum celular em `phones[]`, as ferramentas usam o único celular ligado no adb. Com mais de um ligado, pedem o `device`.

Redes conhecidas: `linkedin`, `x`, `threads`, `facebook`, `instagram`, `tiktok`, `youtube`. Uma rede nova entra com `package`, `shareActivity` (pode ficar vazio) e um guia em `recipes\<rede>.md`.

## Guias de postagem

Cada rede tem um guia em Markdown, em `poster/recipes/<rede>.md`: o passo a passo que o agente segue no app daquela rede, testado no app real quando o arquivo diz que foi. O mesmo guia serve para um post pedido na conversa (ferramenta `post_guide` do servidor) e para o robô.

`poster/lib/recipes.mjs` acha o arquivo, nesta ordem: o `recipe` da rede no `config.json` (caminho absoluto, ou relativo a `recipes\`), depois `<home>\recipes\<rede>.md`, depois o guia que vem com o app. Comentários `<!-- -->` ficam no arquivo e não chegam ao agente. Os campos entre chaves duplas são preenchidos assim:

| Campo | Vem de |
|---|---|
| `{{network}}` | O nome da rede |
| `{{account}}` | A conta do post, ou a da rede no `config.json` |
| `{{author_rule}}` | Uma frase: postar como essa conta e conferir o autor, ou com a conta logada |
| `{{package}}`, `{{share_activity}}` | O app e a tela de post que aceita texto pelo compartilhamento |
| `{{caption_rule}}` | Texto exato pelo `share_text`, ou só ASCII quando o app não tem essa tela |
| `{{final_step}}` | O último passo: esperar o seu OK, publicar, ou ensaiar e descartar |
| `{{phone}}` | O celular que vai postar |
| `{{album}}` | O álbum da galeria onde o `push_media` põe as fotos e vídeos do post |
| `{{common_rules}}` | As regras que valem para todas as redes, escritas uma vez em `poster/lib/recipes.mjs` |

## O robô de postagens

`poster\poster.mjs run` pega na fila o post mais antigo cuja hora chegou e chama o Claude Code sem janela (`claude -p`), só com as ferramentas do borges-android, para publicar pelo app. Ele roda pela tarefa do Agendador a cada `everyMinutes` minutos, dentro de `activeHours`.

Um post é um arquivo em `posts\queue`:

```
---
network: linkedin
account: Minha Página
when: 2026-12-05 09:00
media: foto.png
---
O texto do post, com acentos, emoji e quebras de linha.
```

Ou o mesmo em JSON, com `network`, `account`, `when`, `media` (lista) e `text`. `when` sem fuso é hora local; sem `when`, o post sai na próxima rodada. `media` são caminhos relativos ao arquivo do post, ou absolutos.

| `scheduler` | Padrão | O que é |
|---|---|---|
| `enabled` | `false` | Liga o robô |
| `mode` | `rehearse` | `rehearse` faz tudo menos o botão final e descarta o rascunho. `publish` publica |
| `everyMinutes` | `10` | De quanto em quanto tempo a tarefa roda |
| `activeHours` | `09:00` a `22:00` | Fora desse horário não posta |
| `minMinutesBetweenPosts` | `60` | Intervalo mínimo entre dois posts |
| `maxPostsPerDay` | `5` | Teto por dia |
| `maxAttempts` | `3` | Tentativas antes de o post ir para `failed\` |
| `model` | `sonnet` | O modelo que o Claude Code usa |
| `timeoutSeconds` | `720` | Tempo máximo de um post |

O resultado de cada rodada vai para `posts\history.jsonl`. Um post publicado vai para `posts\done`. Um ensaio que deu certo não se repete para o mesmo texto.

## Estado dividido (state\)

| Arquivo | Quem escreve | Quem lê | O que guarda |
|---|---|---|---|
| `tray.json` | ícone, a cada 2 s | servidor, ícone | `{ "placements": { "<serial>": { "X", "Y", "W", "H", "At" } } }`: onde ficou cada janela, em pixels físicos, e quando (ms desde 1970). `"shortcutPending": true` quando o instalador rodou dentro do app do Claude e deixou o atalho do menu Iniciar para o ícone criar |
| `owner-<serial>.json` | servidor | servidor | Quem mexeu no celular nos últimos 30 s (trava `[outra-sessao]`) |
| `scrcpy.json`, `scrcpy-<serial>.lock` | servidor | servidor | Pid da janela de cada celular e a trava de abertura |
| `cli.json` | servidor, modo shell | servidor, modo shell | Refs e moldura do último print entre chamadas |
| `poster.lock` | robô | robô | Impede duas rodadas ao mesmo tempo |
| `install.json` | instalador | instalador | Escopo do Claude Code, pasta da skill e partes instaladas, para a desinstalação desfazer o mesmo |

## Variáveis de ambiente

| Variável | O que faz |
|---|---|
| `BORGES_ANDROID_HOME` | Pasta de instalação |
| `BORGES_ANDROID_CONFIG` | Outro `config.json` |
| `BORGES_ADB`, `BORGES_SCRCPY`, `BORGES_FFMPEG` | Outro programa, acima do `config.json` |
| `BORGES_ANDROID_SERIAL` | Celular das ferramentas sem `device`, acima do padrão |
| `BORGES_ANDROID_OWNER` | Nome de quem chama, para a trava `[outra-sessao]` (o robô usa `poster`) |
| `BORGES_ANDROID_MIRROR=off` | Não abrir janelas do scrcpy |
| `BORGES_ANDROID_POINTER=off` / `on` | Desliga a seta, ou liga para quem tem `BORGES_ANDROID_OWNER` |

## Linha de comando do servidor

| Comando | Saída |
|---|---|
| `node server.mjs` | O servidor MCP (stdio), como o Claude Code abre |
| `node server.mjs call <ferramenta> chave=valor ...` | Uma ferramenta, sem MCP |
| `node server.mjs phones [--details]` | JSON: cada celular no adb e os do `config.json` que faltam. `--details` lê fabricante, modelo e versão do Android |
| `node server.mjs mirror [celular]` | Abre ou acha a janela do celular. JSON `{status, pid, title, serial, id}` |
| `node server.mjs id [celular]` | O id do adb da conexão em uso, para o `--serial` do scrcpy |
| `node server.mjs doctor` | JSON com Node, adb, scrcpy, config e celulares, para o instalador e para achar problema |

## Nomes no Windows

| Coisa | Nome |
|---|---|
| Tarefas do Agendador | `borges-android bandeja`, `borges-android arrastar`, `borges-android postagens` |
| Atalho no menu Iniciar | `Celulares (borges-android)` |
| Eventos e travas | `Local\BorgesAndroid.Tray.Exit`, `Local\BorgesAndroid.Tray`, `Local\BorgesAndroid.Tray.Show` (abrir o ícone de novo mostra o menu do que já está rodando), `Local\BorgesAndroid.Drag.Exit`, `Local\BorgesAndroid.Drag` |
| Cópia de teste do ajudante de arrastar (`drag.exe --serial`) | `Local\BorgesAndroid.Drag.Test`, `Local\BorgesAndroid.Drag.Test.Exit`, log em `logs\drag-test.log` |
| Servidor MCP no Claude Code | `borges-android` |

## Codificação e testes

Arquivos `.ps1` e `.cs` vão em UTF-8 com BOM: o Windows PowerShell 5.1 e o compilador C# do .NET Framework leem sem BOM como ANSI e estragam os acentos. `.mjs`, `.md` e `.json` vão em UTF-8 sem BOM.

```powershell
node --test server/test poster/test installer/test
powershell -NoProfile -ExecutionPolicy Bypass -File tray\tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File drag\build.ps1 -Tests; drag\tests\bin\unit.exe
powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests.ps1
```

Nenhum teste precisa de celular. Os testes que usam um celular de verdade ficam separados e dizem isso no nome.
