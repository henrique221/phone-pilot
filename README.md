# phone-pilot

Deixa um agente do Claude Code ver e usar o seu celular Android pelo PC, pelo cabo USB ou pelo Wi-Fi.

Você pede na conversa e o agente faz no celular: tira print, lê o que está na tela, toca, digita, abre apps, passa fotos e vídeos entre o celular e o PC e, se você quiser, posta nas redes sociais pelo app de cada rede. Ele não mexe no mouse nem no teclado do PC, então você continua trabalhando enquanto ele usa o celular.

Por enquanto funciona com celular Android e PC com Windows 10 ou 11.

## Instalar

1. Prepare o celular: ligue as Opções do desenvolvedor e a Depuração USB. O [guia por marca](docs/celulares.md) mostra onde fica cada coisa.
2. Ligue o celular no PC pelo cabo.
3. Baixe este repositório e rode `install.cmd`.

O instalador explica cada passo e faz perguntas no caminho. O passo a passo completo, com o que cada passo faz e o que fazer quando algo dá errado, está em [docs/instalacao.md](docs/instalacao.md).

Depois, abra o Claude Code e peça: "tire um print da tela do meu celular".

## Como funciona

O Claude Code abre um pequeno servidor em Node, o servidor MCP do phone-pilot. Quando o agente chama uma ferramenta, como `screenshot` ou `tap`, o servidor manda o comando ao celular pelo adb, a ferramenta de depuração do próprio Android. A tela do celular aparece numa janela do PC pelo scrcpy, e uma seta no celular mostra onde o agente vai tocar.

Junto com o servidor vêm três ajudas:

- Um ícone perto do relógio do Windows, que abre a tela de cada celular numa janela.
- Um ajudante que faz a foto arrastada do PC para a janela do celular aparecer primeiro na galeria.
- Um robô opcional que publica nas redes os posts que você deixa numa fila, pelo app do celular, no horário marcado.

Tudo é configurado num arquivo só, o `config.json`: os celulares, para que serve cada um, e como o agente posta. Em quais redes, com qual conta ou página, se ele espera o seu OK antes de publicar, qual celular posta e os limites do robô. O instalador faz as perguntas e escreve o arquivo.

## Documentação

| Arquivo | Para quem |
|---|---|
| [docs/instalacao.md](docs/instalacao.md) | Instalar, testar, mudar, desinstalar |
| [docs/celulares.md](docs/celulares.md) | Preparar o celular de cada marca, Wi-Fi sem cabo, segurança |
| [poster/README.md](poster/README.md) | Postagens nas redes e o robô da fila |
| [server/README.md](server/README.md) | As ferramentas que o agente usa e os erros de cada uma |
| [tray/README.md](tray/README.md), [drag/README.md](drag/README.md) | O ícone da bandeja e o ajudante de arrastar |
| [docs/arquitetura.md](docs/arquitetura.md) | Como as peças conversam, para quem quer mudar o código |

## Requisitos

- Windows 10 ou 11, com o Windows PowerShell que já vem nele.
- Node 22 ou mais novo.
- Claude Code.
- Um celular Android com Depuração USB e um cabo que passa dados. Para usar sem cabo, Android 11 ou mais novo.

O instalador baixa o [adb](https://developer.android.com/tools/adb) (Android SDK Platform-Tools, do Google) e o [scrcpy](https://github.com/Genymobile/scrcpy) (Genymobile, licença Apache 2.0). Nenhum dos dois vem dentro deste repositório. O instalador confere o SHA-256 de cada download. O [ffmpeg](https://ffmpeg.org) é opcional e serve para o `zoom`: o instalador oferece instalar pelo winget.

## Testes

Nenhum teste precisa de celular:

```powershell
node --test server/test poster/test installer/test
powershell -NoProfile -ExecutionPolicy Bypass -File installer\tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tray\tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File drag\build.ps1 -Tests; drag\tests\bin\unit.exe
```

## Licença

MIT. O texto está em [LICENSE](LICENSE).

## In English

phone-pilot lets a Claude Code agent see and drive your Android phone from a Windows PC, over USB or Wi-Fi: screenshots, the accessibility tree, taps, typing, apps, photo transfer, and optional posting to social networks through each network's phone app. It is an MCP server (Node, no dependencies) on top of adb, with scrcpy windows, a tray icon, a drag-and-drop date fixer and a scheduled posting robot. Run `install.cmd`; it asks questions, downloads pinned and checksummed copies of adb and scrcpy, sets up your phone, and registers the server and its skill with Claude Code. The docs are in Brazilian Portuguese. MIT license.
