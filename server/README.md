# Servidor MCP do borges-android

O servidor deixa um agente do Claude Code ver e usar os celulares Android ligados ao PC, pelo cabo USB ou pelo Wi-Fi. Ele tira print, lê a tela pela acessibilidade, toca, arrasta, digita, aperta teclas, abre apps e passa fotos e vídeos. Tudo vai pelo adb. O mouse e o teclado do PC ficam livres para você.

O Claude Code abre o servidor com `node server.mjs` e conversa com ele por MCP (stdio). Precisa do Node 22 ou mais novo e não tem dependências. A pasta de instalação, o `config.json` e os arquivos de `state\` estão explicados em [docs/arquitetura.md](../docs/arquitetura.md).

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `status` | Celulares ligados, modelo, Android, tela, bateria, app aberto e os celulares do `config.json`. É por onde começar |
| `screenshot` | Print da tela. Os pixels dele viram a referência de `coordinate` |
| `zoom` | Amplia um pedaço do último print para ler letra pequena |
| `snapshot` | Lê a tela pela acessibilidade e numera os itens (refs) |
| `find` | Como o `snapshot`, mas só com os itens que têm um texto |
| `tap`, `long_press` | Toca ou segura um ref, um ponto do print ou um ponto em pixels do celular |
| `scroll`, `swipe` | Rola a tela ou arrasta de um ponto a outro |
| `type` | Digita no campo em foco. Só ASCII imprimível |
| `press_key` | Aperta uma tecla ou uma combinação, como back, home, enter ou ctrl+a |
| `open` | Abre um app pelo pacote, ou um link |
| `list_apps` | Os apps instalados |
| `share_text` | Entrega um texto exato à tela de compartilhar de um app, com acento, emoji e quebra de linha |
| `push_media` | Copia fotos e vídeos do PC para o álbum da galeria (`media.album`) |
| `list_media` | Lista as fotos e os vídeos do celular, os mais novos primeiro, sem abrir nada |
| `pull_media` | Copia fotos e vídeos do celular para uma pasta do PC |
| `copy_media` | Copia fotos e vídeos de um celular para o álbum de outro, passando pelo PC |
| `wait_for` | Espera um texto aparecer ou sumir da tela, ou só espera |
| `post_guide` | O guia para postar numa rede pelo app do celular. Não mexe em celular nenhum |
| `batch` | Várias dessas ferramentas em sequência, numa chamada só |

Os refs mudam a cada `snapshot`, e quase todo toque muda a tela. Por isso o agente tira um `snapshot` novo antes de usar um ref de novo. `coordinate` está em pixels do último `screenshot`, que sai com 540 pixels de largura quando ninguém pede outra.

## Qual celular

Toda ferramenta que mexe num celular aceita `device`. Serve o nome do `config.json`, o serial, o id do adb (como `192.0.2.10:41234`) ou um pedaço do modelo.

Sem `device`, vale o celular padrão do `config.json`, e só ele. Se o padrão não estiver no adb, a ferramenta para com `[sem-celular]` e mostra quais celulares estão lá. Ela não usa outro por conta própria, para um post não sair do celular errado.

Sem nenhum celular no `config.json`, vale o único celular ligado no adb. Com mais de um ligado, a ferramenta pede o `device`.

Um celular que não está no `config.json` funciona com `device=<serial ou modelo>`. A janela dele usa uma faixa de portas própria, tirada do serial, que não bate com a de nenhum celular configurado.

Um celular ligado pelo cabo e pelo Wi-Fi ao mesmo tempo aparece duas vezes no adb. O servidor junta as duas conexões pelo serial e usa o cabo enquanto ele funciona. Quando o cabo sai, segue pelo Wi-Fi. Se o celular só aparece na rede, com a depuração sem fio ligada, o servidor conecta sozinho.

## Quando o config.json muda

A cada chamada, o servidor confere a data e o tamanho do `config.json`. Se o arquivo mudou, a próxima ferramenta já segue o que ele diz: celulares, padrão, álbum, pasta do `pull_media`, janela, seta e postagens. O servidor também avisa o Claude Code para pedir a lista de ferramentas de novo, com as descrições novas.

As instruções gerais do servidor só chegam ao Claude Code quando ele conecta. Para o agente ler as novas, reconecte o servidor (`/mcp` no Claude Code) ou abra outra sessão.

Um `config.json` quebrado no meio de uma edição não derruba nada. O servidor segue com o que tinha lido antes, e o `status` mostra o erro até o arquivo ser corrigido.

## Erros e o que fazer

| Código | O que quer dizer | O que fazer |
|---|---|---|
| `[sem-celular]` | O celular não está no adb, nem pelo cabo nem pelo Wi-Fi | Confira o cabo e a Depuração USB, ou a Depuração sem fio na mesma rede do PC |
| `[nao-autorizado]` | O celular ainda não aceitou este PC | Toque em Permitir no aviso de depuração que aparece no celular |
| `[varios-celulares]` | Há mais de um celular e nenhum foi escolhido, ou o nome serve para mais de um | Passe `device` com o serial |
| `[outra-sessao]` | Outra sessão mexeu no mesmo celular nos últimos 30 segundos | Espere 30 segundos e tente uma vez. `force=true` passa por cima, só quando o usuário pede |
| `[bloqueado]` | O celular está na tela de bloqueio com PIN, padrão ou senha | Só o dono do celular desbloqueia. O agente nunca digita o PIN |
| `[sem-app]` | O app pedido não está instalado | Instale o app, ou confira o pacote com `list_apps` |
| `[sem-suporte]` | Um caractere que `type` não digita, ou um arquivo que não é foto nem vídeo | Para texto exato, use `share_text` |
| `[sem-rede]` | Vem do `post_guide`: a rede não existe, está desligada no `config.json` ou não tem guia | Ligue a rede em `posting.networks` ou escreva o guia em `recipes\<rede>.md` |

Com `[sem-celular]`, `[nao-autorizado]` e `[bloqueado]`, o agente avisa o usuário em vez de trocar de ferramenta ou de celular.

## Variáveis de ambiente

| Variável | O que faz |
|---|---|
| `BORGES_ANDROID_HOME` | A pasta de instalação. Padrão: `%USERPROFILE%\.borges-android` |
| `BORGES_ANDROID_CONFIG` | Outro `config.json` |
| `BORGES_ADB`, `BORGES_SCRCPY`, `BORGES_FFMPEG` | Outro programa. Vale mais que o `config.json` |
| `BORGES_ANDROID_SERIAL` | O celular das ferramentas sem `device`, no lugar do padrão |
| `BORGES_ANDROID_OWNER` | O nome de quem chama, para a trava `[outra-sessao]`. Quem usa fica sem a seta |
| `BORGES_ANDROID_MIRROR` | `off` desliga a janela automática. `on` liga, mesmo com `mirror.enabled: false` |
| `BORGES_ANDROID_POINTER` | `off` desliga a seta. `on` liga, mesmo com `pointer.enabled: false` ou com `BORGES_ANDROID_OWNER` |

Sem `BORGES_ADB`, o servidor usa o adb do `config.json`, depois a cópia em `tools\platform-tools`, depois o do `PATH`. Use sempre o mesmo adb em tudo que mexe nos celulares. Um adb de outra versão derruba o servidor do adb que está rodando, e todo programa que usa os celulares perde a conexão. Alguns programas trazem um adb antigo próprio.

O ffmpeg é opcional. Com ele, os prints vão para o agente em JPEG, menores, e o `zoom` funciona. Sem ele, o `screenshot` manda PNG e o `zoom` para com erro.

## Linha de comando

O mesmo `server.mjs` roda uma ferramenta sem MCP e responde a scripts. A tabela de comandos também está em [docs/arquitetura.md](../docs/arquitetura.md#linha-de-comando-do-servidor).

```powershell
node server.mjs list                                # as ferramentas e o que cada uma faz
node server.mjs call snapshot device="Galaxy A55"   # uma ferramenta, com argumentos chave=valor
node server.mjs call tap ref=3
node server.mjs call post_guide network=linkedin
node server.mjs phones --details                    # JSON com os celulares
node server.mjs mirror "Galaxy A55"                 # acha ou abre a janela do celular
node server.mjs id "Galaxy A55"                     # o id do adb em uso, para o --serial do scrcpy
node server.mjs doctor                              # JSON de diagnóstico
```

`call` aceita os argumentos como `chave=valor` ou como um objeto JSON só. O texto sai no stdout. Uma imagem vai para um arquivo temporário, e a linha `[imagem] <caminho>` diz onde. Entre uma chamada e outra, os refs e a referência do último print ficam em `state\cli.json`, e por isso um `call tap ref=3` depois de um `call snapshot` funciona. Uma ferramenta que falha sai com código 1.

`phones` imprime uma lista em JSON. Primeiro vêm os celulares do adb, depois os do `config.json` que não estão lá. Cada linha fica assim:

```json
{
  "serial": "R5CT11111111",
  "name": "Galaxy A55",
  "model": "SM-A556E",
  "known": true,
  "default": true,
  "state": "device",
  "id": "R5CT11111111",
  "transport": "usb",
  "links": [{ "id": "R5CT11111111", "transport": "usb", "state": "device", "address": null }],
  "mdns": null
}
```

`known` diz se o celular está no `config.json`, e `default` se ele é o padrão. `state` é o estado do adb (`device` quando está pronto, `unauthorized`, `offline`). Um celular do `config.json` fora do adb tem `state` `mdns`, quando ele se anuncia na rede, ou `ausente`. Nesses dois casos, `id` e `transport` vêm `null`. `links` traz cada conexão do celular, e `address` é o ip:porta de uma conexão Wi-Fi. `mdns` é o endereço que o celular anuncia na rede.

Com `--details`, cada linha ganha `manufacturer`, `android` e `marketName`, lidos no próprio celular. Eles vêm `null` quando o celular não responde e vazios quando o celular não tem aquela informação. O nome comercial existe só em algumas marcas.

`doctor` imprime um objeto só e sai com código 0 mesmo quando falta alguma coisa:

```json
{
  "server": { "version": "0.1.0" },
  "node": { "version": "22.12.0", "ok": true },
  "home": "C:\\Users\\voce\\.borges-android",
  "config": { "path": "C:\\Users\\voce\\.borges-android\\config.json", "exists": true, "error": "", "phones": 1 },
  "adb": { "path": "C:\\Users\\voce\\.borges-android\\tools\\platform-tools\\adb.exe", "found": true, "version": "36.0.0-13206524", "error": "" },
  "scrcpy": { "path": "C:\\Users\\voce\\.borges-android\\tools\\scrcpy\\scrcpy.exe", "found": true, "version": "3.3.1", "error": "" },
  "ffmpeg": { "path": "ffmpeg", "found": false, "version": "", "error": "ffmpeg não encontrado" },
  "phones": { "configured": 1, "inAdb": 1, "ready": 1, "list": [], "error": "" }
}
```

`phones.list` traz as mesmas linhas do comando `phones`. Um programa que não foi encontrado não roda, e sem adb a lista vem vazia, com o motivo em `phones.error`.

Quando `phones` ou `mirror` falham, imprimem `{"status":"erro","error":"..."}` e saem com código 1. `mirror` imprime `{status, pid, title, serial, id}`. `status` é `aberta` quando a janela já estava aberta e `abriu` quando o servidor abriu uma. Qualquer outro valor sai com código 1.

## A janela do celular

Antes de uma ferramenta que toca ou lê a tela, o servidor procura uma janela do [scrcpy](https://github.com/Genymobile/scrcpy) que já mostre aquele celular. Uma janela que você mesmo abriu também conta. Se não houver nenhuma, ele abre uma, sem tirar o foco de onde você está digitando. A tela aparece em 1 a 3 segundos, e a janela fica aberta quando o agente termina.

O scrcpy recebe o adb do servidor pelo caminho completo, nunca a cópia que vem ao lado do `scrcpy.exe`. Cada celular usa a sua faixa de portas (`ports` no `config.json`). Duas janelas que abrem juntas na mesma faixa podem trocar as imagens entre si.

A janela reabre onde estava, mesmo depois de você mudar ela de lugar. O ícone da bandeja anota esse lugar em `state\tray.json`. Se o lugar salvo ficou numa tela que não está mais ligada, o scrcpy escolhe onde abrir.

`status`, `zoom`, `list_apps`, `list_media`, `pull_media`, `copy_media` e `post_guide` não abrem janela.

`mirror.enabled: false` no `config.json` ou `BORGES_ANDROID_MIRROR=off` desligam a janela automática. O comando `mirror`, que é o clique no ícone da bandeja, abre a janela mesmo assim. A saída do scrcpy fica em `logs\scrcpy-<serial>.log`.

## A seta do agente

Enquanto o agente age, o celular mostra uma seta roxa onde cada toque vai cair, com uma palavra curta ao lado: tocando, digitando, rolando, abrindo, lendo, olhando, pensando. A seta aparece no celular e na janela do scrcpy. Os prints que o agente recebe nunca mostram a seta.

A seta é um programa pequeno, `cursor/borges-cursor.jar`. O servidor copia o programa para `/data/local/tmp` e roda como o usuário do shell, do mesmo jeito que o scrcpy roda a parte dele no celular. Nada é instalado e nenhuma configuração muda. Quando o servidor fecha, o programa fecha junto e a seta some.

`pointer.enabled: false` no `config.json` ou `BORGES_ANDROID_POINTER=off` desligam a seta. Quem chama com `BORGES_ANDROID_OWNER` fica sem a seta, a não ser com `BORGES_ANDROID_POINTER=on`. O robô de postagens chama assim, porque ninguém está olhando e cada passo fica mais rápido sem ela. Se o celular não deixar o programa desenhar, o servidor segue sem a seta e tenta de novo 5 minutos depois. O `status` diz por quê.

Para compilar a seta de novo, rode `bash cursor/build.sh` com `JAVA_HOME` apontando para um JDK 11 ou mais novo e `ANDROID_SDK_ROOT` (ou `ANDROID_HOME`) apontando para o Android SDK. O SDK precisa de `platforms/android-36` e `build-tools/35.0.0`. `ANDROID_PLATFORM` e `BUILD_TOOLS` trocam essas versões. O servidor copia o jar novo para cada celular na próxima vez que a seta começa.

## Fotos e vídeos

`push_media` copia os arquivos para `Pictures/<álbum>` e `Movies/<álbum>` no celular, na ordem pedida, e espera a galeria registrar cada um. O álbum é o `media.album` do `config.json`, `Claude` se ninguém mudar. Depois, o agente anexa os arquivos pelo botão de foto do próprio app. Um arquivo mandado direto do shell para um app chega vazio, porque o adb não consegue dar ao app a permissão de ler.

`push_media` com `clear=true` ou `remove=true` apaga tudo o que está no álbum. Por isso o álbum precisa de um nome só dele, que não guarde fotos suas.

`list_media`, `pull_media` e `copy_media` passam arquivos só pelo adb. Elas não abrem janela, não mostram a seta e não mexem na tela. `pull_media` grava em `<media.pullFolder>\<celular>`, ou em `Downloads\Celulares\<celular>` na sua pasta de usuário. Cada arquivo mantém a data que tinha no celular, e um nome que já existe na pasta ganha ` (2)`.

## Postagens

`post_guide network=<rede>` devolve a regra do `config.json` para aquele post e o passo a passo da rede. A regra diz qual celular posta, quais são os reservas e se o agente precisa do seu OK antes do botão final. O guia vem de `recipes\<rede>.md` na pasta de instalação ou do que vem com o app. Como o servidor acha e preenche um guia está em [docs/arquitetura.md](../docs/arquitetura.md#guias-de-postagem).

## Limites

- `type` só digita ASCII imprimível. Para acento, emoji ou quebra de linha exata, o caminho é `share_text`. Alguns apps perdem letras digitadas de uma vez, e `slowly=true` manda uma tecla por vez.
- O Android 16 não tem comando de shell para a área de transferência.
- Um celular bloqueado com PIN só volta a funcionar quando o dono desbloqueia. Para usar sem ninguém por perto, deixe a tela acesa enquanto carrega (Opções do desenvolvedor, Permanecer ativo).
- O `snapshot` pode falhar enquanto um vídeo ou uma animação roda. O servidor tenta três vezes. Depois disso, o caminho é `screenshot` com `coordinate`.
- No Xiaomi, tocar e digitar pelo adb precisa de "Depuração USB (Configurações de segurança)" ligada nas opções do desenvolvedor.
- Enquanto a depuração sem fio está ligada, todo aparelho da rede vê o anúncio do celular e chega à porta dele. Só entra quem tem uma chave autorizada. Mas quem tem a chave deste PC (`%USERPROFILE%\.android\adbkey`) e está na mesma rede controla o celular inteiro. O Android desliga a depuração sem fio quando o celular troca de rede.
- A seta foi testada só com o celular em pé.
- A janela automática e o comando `mirror` só funcionam no Windows.

## Testes

```powershell
node --test server/test
```

Nenhum teste precisa de celular. Os testes que sobem o servidor apontam o adb, o scrcpy e o ffmpeg para arquivos que não existem e desligam a janela e a seta.
