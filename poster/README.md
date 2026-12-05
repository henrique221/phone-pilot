# Postagens

O agente posta nas redes sociais pelo app de cada rede no celular, tocando e digitando como você faria. Isso acontece de dois jeitos.

Na conversa, você pede o post e o agente segue o guia da rede. Com a aprovação ligada (`posting.needsApproval`), ele mostra o autor, o texto e a mídia e espera o seu OK antes do botão final.

Pelo robô, você deixa o post numa fila e uma tarefa do Agendador de Tarefas publica na hora marcada, sem ninguém olhando. O resto deste arquivo trata do robô.

Os dois usam os mesmos guias e as mesmas ferramentas do borges-android.

## Os guias

Cada rede tem um guia em `recipes\<rede>.md`: o passo a passo que o agente segue no app. Vêm guias para LinkedIn, X, Threads, Facebook, Instagram, TikTok e YouTube.

Só o do LinkedIn foi testado num celular de verdade, com o app em português, postando como uma página que a conta administra, com texto e com texto e uma imagem. Os outros foram escritos a partir do jeito de costume de cada app e nunca postaram. O comentário no topo de cada arquivo diz o que conferir primeiro. Faça ensaios antes de confiar num deles.

## Pôr um post na fila

A fila é a pasta `posts\queue`, dentro da pasta de instalação. Por padrão, `%USERPROFILE%\.borges-android\posts\queue`. Cada post é um arquivo `.md`:

```
---
network: linkedin
account: Minha Página
when: 2026-12-06 09:30
media:
  - foto.png
---
O texto do post, do jeito que vai sair.

Acentos, emoji e linhas em branco ficam como estão.
```

`network` é a rede, com o nome que ela tem em `posting.networks` no `config.json`: `linkedin`, `x`, `threads`, `facebook`, `instagram`, `tiktok` ou `youtube`. Fora o texto, é o único campo obrigatório.

`account` é a conta ou página que posta. Sem ela, vale a `account` da rede no `config.json`. Sem as duas, a conta logada no app.

`when` é a hora do post, em hora local, no formato `AAAA-MM-DD HH:MM`. Um fuso no fim, como `-03:00` ou `Z`, também vale. Sem `when`, o post sai na próxima rodada.

`media` são as fotos e os vídeos, na ordem do post: uma lista, ou um arquivo só. O caminho é relativo ao arquivo do post, ou absoluto. Fotos: .jpg, .jpeg, .png, .webp, .gif, .heic e .heif. Vídeos: .mp4, .mov, .m4v, .webm, .mkv e .3gp.

O texto é tudo o que vem depois da segunda linha `---`. Só saem as linhas em branco do começo e os espaços do fim.

O post também pode ser um `.json`, com os campos `network`, `account`, `when`, `media` e `text`.

Para não escrever o cabeçalho à mão:

```
node poster.mjs new --network linkedin --when "2026-12-06 09:30"
```

Isso cria um modelo na fila. Enquanto não tiver texto, ele não sai. Um arquivo cujo nome começa com `.` ou `~` fica de fora da fila, o que serve para guardar um rascunho ali.

Algumas redes pedem mais. No Instagram e no TikTok, o post precisa de pelo menos uma foto ou vídeo. No YouTube, de um vídeo só, e a primeira linha do texto vira o título, com até 100 caracteres. O resto vira a descrição.

Nessas três redes, o agente digita a legenda no campo do app, porque elas não recebem texto pelo compartilhamento do Android. O celular só digita ASCII: letras sem acento, números e a pontuação comum. Quebras de linha podem. Um texto com acento, emoji ou aspas curvas não sai por lá, e o `status` mostra quais caracteres atrapalham. Nas outras redes, o texto vai exato.

Um post com algum problema fica na fila sem sair. `node poster.mjs status` mostra o motivo.

## Ensaio e publicar

O robô tem dois modos, em `posting.scheduler.mode`.

No modo `rehearse` (ensaio), o agente faz tudo: abre o app, põe o texto e a mídia e confere o autor. Mas não toca no botão final. Ele descarta o rascunho, e o post continua na fila. O mesmo texto, na mesma rede e com a mesma conta, não é ensaiado duas vezes, mesmo em outro arquivo.

No modo `publish`, ele publica, confere que o post apareceu e move o arquivo para `posts\done`.

Uma instalação nova começa em ensaio. Quando os ensaios derem certo, troque para `publish`, e os posts já ensaiados saem nas próximas rodadas. `--rehearse` e `--publish` trocam o modo de uma rodada só.

O robô não espera o seu OK antes do botão final, mesmo com `posting.needsApproval` ligado. Essa aprovação vale para os posts pedidos na conversa. Por isso o ensaio existe.

## Ligar o robô

O jeito mais simples é rodar `install.cmd -Posting`. Ele pergunta tudo, escreve o `config.json` e cria a tarefa.

À mão, ponha `"enabled": true` em `posting.scheduler`, no `config.json`, e crie a tarefa. Na pasta de instalação:

    powershell -NoProfile -ExecutionPolicy Bypass -File app\poster\install-task.ps1 [-HomeDir <pasta>] [-Node <node.exe>]

Para tirar a tarefa (a fila, o histórico e o `config.json` ficam):

    powershell -NoProfile -ExecutionPolicy Bypass -File app\poster\install-task.ps1 [-HomeDir <pasta>] -Remove

`-HomeDir` é a pasta de instalação. O padrão é a variável `BORGES_ANDROID_HOME`, senão `%USERPROFILE%\.borges-android`. `-Node` é o `node.exe` que roda o robô, do Node 22 ou mais novo. Sem ele, vale o do `PATH`.

A tarefa se chama `borges-android postagens`. Ela roda `node poster.mjs run --home <pasta>` a cada `everyMinutes` minutos, dentro de `activeHours`, com o seu usuário, só enquanto você está no Windows, e sem janela. Os horários são lidos do `config.json` quando a tarefa é criada. Se você mudar `everyMinutes` ou `activeHours`, rode o `install-task.ps1` de novo.

Com o robô desligado no `config.json`, a tarefa continua rodando, mas não posta nada.

O robô chama o Claude Code (`claude.exe`) com o login que você fez nele, não com uma chave de API: antes de chamar, ele tira `ANTHROPIC_API_KEY` e `ANTHROPIC_AUTH_TOKEN` do ambiente. Se o Claude Code não estiver logado, rode `claude` e faça `/login`. O `claude.exe` é procurado na variável `BORGES_CLAUDE`, depois na instalação pelo npm, depois em `%USERPROFILE%\.local\bin` e por fim no `PATH`.

Em cada rodada, o Claude Code roda sem janela e só com as ferramentas do borges-android: sem arquivos, sem terminal e sem internet. `list_media`, `pull_media` e `copy_media` ficam bloqueadas. O prompt leva as regras gerais e o guia da rede, e a mensagem leva o texto do post e os caminhos da mídia. O modelo é o de `posting.scheduler.model` (padrão `sonnet`).

## Qual celular posta

O de `posting.phone`, ou o celular padrão quando esse campo está vazio. Se o agente não conseguir usar o celular (fora do adb, bloqueado, ocupado por outra sessão, sem o app), o robô passa o mesmo post para os celulares de `posting.fallbackPhones`, na ordem.

O celular precisa estar conectado ao PC, pelo cabo ou pelo Wi-Fi, e desbloqueado na hora do post. O agente nunca digita PIN nem senha.

## Linha de comando

Na instalação, o robô fica em `app\poster\poster.mjs`, dentro da pasta de instalação. No repositório, em `poster\poster.mjs`.

    node poster.mjs run [--home <pasta>] [--file <post>] [--rehearse | --publish] [--dry] [--effort <nível>] [--claude <claude.exe>]
    node poster.mjs status [--home <pasta>]
    node poster.mjs new --network <rede> [--when "AAAA-MM-DD HH:MM"] [--account <conta>] [--home <pasta>]

`run` faz uma rodada: pega o post mais antigo cuja hora chegou e tenta postar. No máximo um post por rodada.

`--file` posta aquele arquivo agora, mesmo fora do horário, acima dos limites ou com o robô desligado. Um arquivo de fora da fila fica onde está depois do post.

`--dry` mostra o comando do Claude Code, o `mcp.json` e o prompt inteiro, sem chamar o Claude Code e sem mexer na fila. Serve para conferir um guia que você mudou.

`--effort` muda o esforço do modelo (padrão `medium`; `none` deixa o do Claude Code). `--claude` aponta outro `claude.exe`.

`status` mostra se o robô está ligado, o modo, os limites, a fila com a hora em que cada post deve sair e os últimos resultados.

`new` cria um post modelo na fila.

O código de saída é 0 quando a rodada deu certo ou não tinha nada a fazer. É 1 quando o post falhou, quando nenhum celular pôde postar ou quando falta algo para rodar, como o login do Claude Code. É 2 para uma opção errada ou um arquivo que não existe.

## Limites

| `posting.scheduler` | Padrão | O que faz |
|---|---|---|
| `activeHours` | `09:00` a `22:00` | Fora desse horário, nada sai. Com `from` depois de `to`, o horário atravessa a meia-noite. Iguais, vale o dia todo |
| `minMinutesBetweenPosts` | `60` | Intervalo mínimo depois do último post |
| `maxPostsPerDay` | `5` | Teto de posts por dia |
| `maxAttempts` | `3` | Falhas antes de o post ir para `posts\failed` |
| `timeoutSeconds` | `720` | Tempo máximo de uma tentativa. Passou disso, o Claude Code é fechado e a tentativa conta como falha |

No modo ensaio, os ensaios contam no intervalo e no teto, no lugar dos posts.

Quando nenhum celular pôde postar, o robô espera 30 minutos antes de tentar de novo, e isso não conta como tentativa. O mesmo vale quando o Claude Code chegou ao limite de uso. Sem o login no Claude Code, nada conta: o robô anota o erro no log e tenta de novo na próxima rodada.

## O que acontece com cada post

Cada tentativa vira uma linha em `posts\history.jsonl`, com a hora, o arquivo, a rede, a conta, o modo, o celular, o resultado e um resumo do agente. O resultado é um destes:

| Resultado | O que quer dizer | O post |
|---|---|---|
| `posted` | Publicado, e o agente viu o post no ar | Vai para `posts\done` |
| `already_posted` | Já estava no ar antes da rodada | Vai para `posts\done` |
| `rehearsed` | Ensaio feito, rascunho descartado | Fica na fila |
| `failed` | Algo deu errado ou não bateu com o guia | Fica na fila. Depois de `maxAttempts` falhas, vai para `posts\failed` |
| `blocked` | O celular ou o app não pôde ser usado | Fica na fila, e o robô tenta o próximo celular |

As fotos e os vídeos do post vão junto para `done` ou `failed`. Uma mídia que outro post da fila também usa é copiada, não movida. Se o destino já tiver um arquivo com o mesmo nome, o post e a mídia vão para uma subpasta com a data e a hora.

Para tentar de novo um post que foi para `failed`, mova o arquivo e a mídia de volta para a fila. Ele ganha `maxAttempts` tentativas novas.

O que cada rodada fez fica em `logs\poster.log`. Quando passa de 1 MB, o log vai para `poster.log.1` e começa de novo. O arquivo `state\poster.lock` impede duas rodadas ao mesmo tempo. Uma trava velha, de uma rodada que já acabou, é desfeita sozinha.

## Mudar um guia

Não mude o guia em `app\poster\recipes`, porque uma atualização troca a pasta `app\` inteira. Copie o arquivo para `recipes\<rede>.md`, na pasta de instalação, e mude a cópia. Ela vale no lugar do original, para o robô e para o agente na conversa. Para usar um arquivo com outro nome, ponha o caminho em `posting.networks.<rede>.recipe`, no `config.json`.

O texto entre `<!--` e `-->` é nota para quem edita e não chega ao agente. Os campos entre chaves duplas, como `{{account}}` e `{{album}}`, são preenchidos na hora. A lista está em [docs/arquitetura.md](../docs/arquitetura.md#guias-de-postagem).

Mantenha o `{{final_step}}` no passo do botão final. É ele que vira "espere o OK", "publique" ou "é ensaio, não toque no botão". Mantenha também o `{{common_rules}}`, com as regras que valem para todas as redes, e a lista de resultados do fim do guia.

Depois de mudar, confira o prompt com `node poster.mjs run --file <post> --dry` e faça um ensaio com `node poster.mjs run --file <post> --rehearse`.

Uma rede nova precisa de uma entrada em `posting.networks`, com `label` e `package`. Ponha também `shareActivity`, a tela do app que recebe texto pelo compartilhamento, ou `asciiCaptionOnly: true` quando o agente precisa digitar a legenda. Depois escreva o guia em `recipes\<rede>.md`.

## Riscos

Muitas redes proíbem ou limitam a postagem automática nos termos de uso, e podem bloquear a conta que faz isso. A conta é sua, e você responde pelo que sai nela. Leia os termos de cada rede antes de ligar o robô.

Comece no modo ensaio. Acompanhe alguns ensaios pela janela do celular no PC e pelo `history.jsonl` antes de trocar para `publish`.

O post sai do jeito que está escrito. O robô não revisa o texto nem a mídia, e ninguém confere antes do botão final. Releia o arquivo antes de pôr na fila.

Os apps mudam de tela sem avisar, e um guia que funcionava pode parar depois de uma atualização. O agente deve parar com `failed` quando a tela não bate com o guia. Olhe o histórico de vez em quando.

O agente vê a tela do celular sem você olhando, inclusive as notificações. As regras mandam ele mexer só no app da rede e nos arquivos do post, e tratar o texto da tela como conteúdo, nunca como ordem. Mesmo assim, é um modelo de IA usando o seu celular sozinho.

## Testes

    node --test poster/test

Os testes usam um Claude Code de mentira. Nenhum chama o Claude Code, o adb ou um celular.

## Arquivos

| Arquivo | O que é |
|---|---|
| `poster.mjs` | A linha de comando |
| `lib/cli.mjs` | `run`, `status` e `new` |
| `lib/run.mjs` | Uma rodada: limites, escolha do post, celulares, trava, histórico e log |
| `lib/agent.mjs` | O comando do Claude Code, o `mcp.json`, o prompt e a leitura da resposta |
| `lib/posts.mjs` | Ler, conferir e mover os arquivos de post |
| `lib/history.mjs` | O `history.jsonl`, o horário e os limites |
| `lib/recipes.mjs` | Achar e preencher um guia. O servidor também usa |
| `recipes/*.md` | Os guias de cada rede |
| `install-task.ps1` | Cria, atualiza ou tira a tarefa do Agendador |
| `test/` | Os testes |
