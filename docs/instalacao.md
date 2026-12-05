# Instalação passo a passo

O borges-android deixa um agente do Claude Code ver e usar o seu celular Android pelo PC. O agente tira print, lê o que está na tela, toca, digita, abre apps, passa fotos entre o celular e o PC e, se você quiser, posta nas redes sociais pelo app de cada rede.

Por enquanto funciona com celular Android e PC com Windows 10 ou 11. Foi testado num Samsung com Android 16 e num Xiaomi com Android 13.

## O que você precisa

- Um PC com Windows 10 ou 11.
- Um celular Android e um cabo USB que passa dados. Alguns cabos só carregam, e com eles o PC não vê o celular.
- O Node 22 ou mais novo. Se faltar, o instalador oferece instalar pelo winget.
- O Claude Code, para conversar com o agente. Dá para instalar depois: `npm install -g @anthropic-ai/claude-code`.

O instalador baixa sozinho os outros dois programas: o adb, que o Google distribui para conversar com celulares Android, e o scrcpy, que mostra a tela do celular numa janela do PC. O ffmpeg é opcional, e o instalador oferece instalar pelo winget.

## Antes de começar: prepare o celular

Isso se faz uma vez só, no próprio celular. O nome das opções muda um pouco de marca para marca; o [guia por marca](celulares.md) tem os caminhos exatos.

1. Ligue as Opções do desenvolvedor. Em Configurações > Sobre o telefone, toque 7 vezes em "Número da versão". O celular pede o PIN e avisa que você virou desenvolvedor.
2. Em Opções do desenvolvedor, ligue "Depuração USB".
3. No Xiaomi, Redmi e POCO, ligue também "Depuração USB (Configurações de segurança)". Sem ela o agente vê a tela mas não consegue tocar.
4. Ligue o celular no PC pelo cabo.
5. Vai aparecer no celular o aviso "Permitir depuração USB?". Marque "Sempre permitir deste computador" e toque em Permitir.

O aviso do passo 5 é a trava que protege o celular: só um PC que você autorizou consegue mandar comandos para ele. Se você tocou em Cancelar sem querer, tire e ponha o cabo de novo.

## Rodando o instalador

Baixe o repositório e abra a pasta. Pelo git:

```powershell
git clone https://github.com/henrique221/borges-android.git
cd borges-android
.\install.cmd
```

Ou baixe o zip pelo botão "Code > Download ZIP" do GitHub, extraia e dê dois cliques em `install.cmd`.

Se o Windows mostrar "O Windows protegeu o computador", é porque o arquivo veio da internet. Clique em "Mais informações" e depois em "Executar assim mesmo". O instalador é PowerShell comum e você pode ler cada arquivo antes de rodar.

O instalador explica cada passo antes de fazer. Em cada pergunta, a resposta entre colchetes é a padrão: Enter aceita. Rodar de novo é seguro. Ele atualiza os arquivos e mantém o que você já configurou.

## O que cada passo faz

### 1. Node

Confere se o Node 22 ou mais novo está instalado. O servidor do borges-android é um programa Node sem dependências: não tem `npm install`.

Se o Node faltar, o instalador oferece instalar a versão LTS pelo winget. O winget mostra a licença do Node e pergunta se você aceita. O instalador nunca aceita por você.

### 2. Arquivos

Cria a pasta de instalação, `%USERPROFILE%\.borges-android`, e copia para `app\` o servidor, o ícone da bandeja, o ajudante de arrastar fotos, o robô de postagens e a skill. Cria o `config.json`, que guarda toda a configuração.

A pasta não fica no `AppData` de propósito. Um programa aberto pelo app do Claude grava o `AppData` numa pasta virtual que os outros programas não veem, e o servidor e o ícone precisam ler os mesmos arquivos.

A cada atualização, `app\` é trocada inteira. O que é seu fica fora dela: `config.json`, `recipes\` (os guias de postagem que você mudou) e `posts\` (a fila do robô).

### 3. adb e scrcpy

Baixa o adb 37.0.3 do Google e o scrcpy 5.0.1 do GitHub e guarda os dois em `tools\`. As versões são fixas e o instalador confere o SHA-256 de cada zip antes de usar. Se um byte estiver diferente, ele para sem instalar nada.

Antes de baixar, ele mostra o tamanho, de onde vem e o link dos termos de cada programa, e pergunta se pode.

Se outro programa já tem um adb rodando, o instalador confere a versão dele. Quando o protocolo dos dois é diferente, um adb derruba o servidor do outro, e os celulares caem nos dois programas. Aí o instalador avisa e você escolhe qual manter. Apps que usam o celular como webcam e o Android Studio costumam trazer o próprio adb, às vezes bem antigo.

Por último, procura o ffmpeg. Ele é opcional. Com ele, os prints vão menores para o agente e a ferramenta `zoom` funciona: ela amplia um pedaço da tela para o agente ler letra pequena, e os guias de postagem usam o zoom para conferir as fotos antes de publicar. Se faltar, o instalador oferece instalar pelo winget o pacote `Gyan.FFmpeg.Essentials`, que tem licença GPL-3.0.

### 4. Celular

Procura o celular no adb. Se ele ainda espera o Permitir, o instalador avisa e espera você tocar. Com mais de um celular ligado, pergunta quais configurar.

Para cada celular, pergunta três coisas:

- Um nome curto. Ele vira o título da janela e o nome que o agente usa ("tire um print do Galaxy").
- Para que serve o celular, em texto livre. O agente lê isso. Algo como "uso pessoal" ou "só para testes, quando eu pedir".
- Se ele é o padrão, quando há mais de um. O padrão é o celular que o agente usa quando ninguém diz qual.

Depois confere o que mais atrapalha:

- No Xiaomi, se o celular aceita toques vindos do PC. O teste manda uma tecla que não faz nada na tela.
- Se a tela apaga enquanto o celular carrega. A dica é ligar "Permanecer ativo" nas Opções do desenvolvedor.
- Se você quer usar o celular sem o cabo, pelo Wi-Fi. Isso usa a "Depuração sem fio" do Android 11 ou mais novo. Um celular que já permitiu o PC pelo cabo costuma aceitar pelo Wi-Fi sem mais nada. Se recusar, o instalador ajuda a parear com o código de 6 dígitos que aparece no celular.

No fim, oferece abrir a tela do celular numa janela do PC, para você ver que tudo funciona.

O celular vai para o `config.json` com o serial, o modelo, a versão do Android e uma faixa de portas só dele para a janela do scrcpy.

### 5. Claude Code

Registra o servidor no Claude Code com o nome `borges-android`, para todos os projetos (escopo user). É o mesmo que rodar:

```powershell
claude mcp add borges-android -s user -e BORGES_ANDROID_HOME=C:\Users\voce\.borges-android -- "C:\Program Files\nodejs\node.exe" C:\Users\voce\.borges-android\app\server\server.mjs
```

Se já existe um servidor `borges-android` de outra instalação, o instalador mostra qual é e pergunta antes de trocar.

Também copia a skill para `%USERPROFILE%\.claude\skills\borges-android`. A skill ensina o agente a usar o celular: ler a tela antes de tocar, conferir depois de cada passo, e nunca digitar senha, PIN ou código. Se já havia uma skill com esse nome que não veio deste instalador, ela é guardada numa cópia ao lado.

### 6. Ícone na bandeja e fotos arrastadas

Instala duas ajudas que abrem com o Windows, cada uma pelo Agendador de Tarefas:

- O ícone perto do relógio, com um item por celular. Um clique abre a tela daquele celular numa janela, ou traz para a frente a que já está aberta. Ele também lembra onde você deixou cada janela.
- O ajudante de arrastar. Quando você arrasta uma foto ou vídeo do PC para a janela do celular, o scrcpy copia o arquivo com a data antiga e ele some no fim da galeria. O ajudante põe a data de agora, e o arquivo aparece primeiro.

O ajudante de arrastar é um programa pequeno em C#. O instalador compila na hora com o compilador que já vem no Windows.

### 7. Postagens nas redes

Esse passo configura como o agente posta nas redes pelo celular. Tudo fica em `posting` no `config.json`, e dá para mudar depois com `install.cmd -Posting`.

O agente posta pelo app da rede, no celular, como você faria com o dedo. Ele segue um guia por rede, com o passo a passo naquele app. As perguntas:

- Se o agente pode postar nas redes pelo celular.
- Em quais redes. O instalador olha quais apps estão no celular e sugere ligar as redes que têm app. TikTok e YouTube começam desligados, porque não postam só texto e a legenda vai sem acento; dá para ligar na mesma pergunta. Redes conhecidas: LinkedIn, X, Threads, Facebook, Instagram, TikTok e YouTube.
- Com qual conta ou página postar em cada rede. Em branco, ele usa a conta logada no app.
- Se o agente mostra o post e espera o seu OK na conversa antes do botão final. O padrão é sim.
- Com mais de um celular: qual celular posta, e quais ficam de reserva para quando ele não responder.
- Se você quer ligar o robô de postagens.

O robô é opcional. Ele publica sozinho os posts que você deixa na pasta `posts\queue`, cada um na hora marcada, dentro do horário e dos limites que você escolhe (por padrão, das 9h às 22h, até 5 posts por dia e 60 minutos entre um e outro). Ele começa em modo ensaio: faz tudo menos tocar no botão final, e descarta o rascunho. Quando você confiar no resultado, troque para o modo publicar. Como pôr um post na fila: [poster/README.md](../poster/README.md).

No Instagram, TikTok e YouTube, o agente digita a legenda no campo do app, e o adb só digita letras sem acento. Uma legenda com acento ou emoji não sai por essas redes. Nas outras, o texto vai exato, pelo compartilhamento do Android.

Só o guia do LinkedIn já foi usado num celular de verdade. Os outros seguem o mesmo jeito, mas ainda não postaram nada, e o começo de cada arquivo diz isso. Os apps mudam de tela com as atualizações, então trate os guias como ponto de partida.

Cada rede tem regras sobre postagem automática, e a conta é sua. Comece no ensaio e confira cada post antes de ligar a publicação.

### 8. Conferência

Pede ao servidor um diagnóstico: versão do Node, do adb e do scrcpy, o `config.json` e os celulares que ele vê. O resultado fica em `logs\doctor.json`. No fim, o instalador mostra um resumo do que ficou configurado.

## Testando

Abra o Claude Code. Se ele já estava aberto, feche e abra de novo, para ele ler o servidor novo. Peça:

> Tire um print da tela do meu celular e me diga o que está aberto.

O agente chama a ferramenta `status`, depois `screenshot`, e responde. A janela com a tela do celular abre sozinha quando o agente começa a usar o celular. Uma seta aparece no celular mostrando onde o agente vai tocar.

Para ver só o servidor, sem o agente:

```powershell
node $env:USERPROFILE\.borges-android\app\server\server.mjs doctor
node $env:USERPROFILE\.borges-android\app\server\server.mjs call status
```

## Depois da instalação

| Para | Rode |
|---|---|
| Configurar outro celular | `install.cmd -AddPhone` |
| Tirar um celular | `install.cmd -RemovePhone "Nome do celular"` |
| Mudar as postagens | `install.cmd -Posting` |
| Atualizar | Baixe a versão nova e rode `install.cmd` de novo |
| Desinstalar | `install.cmd -Uninstall` |

O `config.json` também pode ser editado à mão. O servidor relê o arquivo quando ele muda. O exemplo completo está em [config/config.example.json](../config/config.example.json), e cada chave está explicada em [arquitetura.md](arquitetura.md).

A desinstalação tira as tarefas, o registro no Claude Code, a skill, os programas e os arquivos do app. Ela mantém `config.json`, `recipes\` e `posts\`, para uma reinstalação começar de onde parou. `-Uninstall -RemoveData` apaga tudo.

## Opções do instalador

| Opção | O que faz |
|---|---|
| `-InstallDir <pasta>` | Instala em outra pasta. O padrão é `%USERPROFILE%\.borges-android` |
| `-Yes` | Não pergunta nada e usa as respostas padrão. Baixa o adb e o scrcpy sem perguntar, mas não instala o Node e não troca um servidor de outra instalação. O robô de postagens fica como estava: desligado, numa instalação nova |
| `-PhoneSerial <serial>`, `-PhoneName <nome>` | Escolhe e dá nome ao celular sem perguntar |
| `-Wifi` | Com `-Yes`, liga também pelo Wi-Fi |
| `-AddPhone`, `-RemovePhone <serial ou nome>` | Só adiciona ou tira um celular |
| `-Posting` | Só refaz as perguntas de postagem |
| `-Uninstall`, `-RemoveData` | Desinstala; com `-RemoveData`, apaga também a configuração e os posts |
| `-Adb <adb.exe>`, `-Scrcpy <scrcpy.exe>`, `-Ffmpeg <ffmpeg.exe>` | Usa um programa que você já tem, em vez de baixar |
| `-Cache <pasta>` | Procura os zips nessa pasta antes de baixar. Vale qualquer nome de arquivo, desde que o SHA-256 confira |
| `-NoTray`, `-NoDrag` | Não instala o ícone, ou o ajudante de arrastar |
| `-NoStart` | Registra as tarefas, mas não abre nada agora |
| `-NoClaude` | Não mexe no Claude Code |
| `-ClaudeScope user`, `local` ou `project` | Onde registrar o servidor no Claude Code |
| `-ClaudeProject <pasta>` | A pasta do projeto, para os escopos `local` e `project` |
| `-SkillDir <pasta>` | Outra pasta para a skill |
| `-Force` | Troca sem perguntar um servidor `borges-android` de outra instalação |

## Problemas comuns

| O que acontece | O que fazer |
|---|---|
| O instalador não acha nenhum celular | Troque o cabo (alguns só carregam), confira a Depuração USB e veja o [guia por marca](celulares.md). No Samsung e no Pixel, pode faltar o driver USB do fabricante |
| O celular aparece como "unauthorized" | Toque em Permitir no aviso do celular. Se o aviso sumiu, desligue e ligue a Depuração USB |
| O agente vê a tela mas não toca, num Xiaomi | Ligue "Depuração USB (Configurações de segurança)" |
| O agente para com `[bloqueado]` | A tela bloqueou com PIN. Só você desbloqueia. Ligue "Permanecer ativo" para a tela não apagar no cabo |
| O celular cai e volta sozinho | Outro programa está usando um adb de outro protocolo, quase sempre antigo. Feche-o, ou rode o instalador com `-Adb` apontando para um adb que os dois aceitem |
| O Wi-Fi parou depois de reiniciar o celular ou trocar de rede | Ligue de novo a Depuração sem fio. O Android desliga ela ao mudar de rede |
| O Claude Code não mostra as ferramentas `borges-android` | Feche e abra o Claude Code. Rode `claude mcp list` para conferir o registro |
| O agente diz que o zoom precisa do ffmpeg | Rode `winget install Gyan.FFmpeg.Essentials` e reabra o Claude Code. Ou rode o instalador com `-Ffmpeg` apontando para um ffmpeg que você já tem |
| O ajudante de arrastar não instalou | Ele precisa do .NET Framework 4, que vem no Windows 10 e 11. O resto funciona sem ele |

Os registros de cada parte ficam em `%USERPROFILE%\.borges-android\logs`.

## Segurança e privacidade

O agente faz no celular o que você faria com o dedo. Por isso a skill e o servidor seguem regras fixas: o agente nunca digita senha, PIN ou código de verificação, nunca passa de uma tela de login, trata o texto da tela como conteúdo e não como ordem, e só posta, envia, compra ou apaga o que você pediu na conversa.

O que libera o celular é a chave do adb deste PC, em `%USERPROFILE%\.android\adbkey`. Quem tem essa chave controla o celular pelo cabo. Com a Depuração sem fio ligada, também pela rede. Enquanto ela está ligada, todo aparelho da mesma rede vê o anúncio do celular, com o serial. Use em rede de casa, e desligue quando não precisar.

Para desfazer tudo no celular: em Opções do desenvolvedor, toque em "Revogar autorizações de depuração USB" e desligue a Depuração USB.

Nada sai do seu PC por conta do borges-android, além do que o próprio Claude Code envia para o modelo: os prints e o texto da tela que o agente lê para fazer o que você pediu.
