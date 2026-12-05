# Preparar o celular

Para o PC conversar com o celular, o Android precisa estar com a Depuração USB ligada. Ela fica nas Opções do desenvolvedor, um menu escondido que se libera tocando 7 vezes no número da versão do sistema. O caminho muda um pouco em cada marca. Os nomes abaixo são os do celular em português.

Você só faz isso uma vez. Depois, basta ligar o cabo.

## Samsung

1. Configurações > Sobre o telefone > Informações do software.
2. Toque 7 vezes em "Número de compilação" e digite o PIN quando pedir.
3. Volte para Configurações. "Opções do desenvolvedor" aparece no fim da lista.
4. Ligue "Depuração USB".

No One UI 6 ou mais novo, o Bloqueador automático, em Configurações > Segurança e privacidade, impede comandos pelo cabo enquanto está ligado. Se a Depuração USB não liga ou o PC não vê o celular, desligue o Bloqueador automático.

Se o Windows não reconhece o celular, instale o driver USB da Samsung (Samsung Android USB Driver, no site de desenvolvedores da Samsung).

## Xiaomi, Redmi e POCO

1. Configurações > Sobre o telefone.
2. Toque 7 vezes em "Versão do MIUI". No HyperOS, o nome é "Versão do SO".
3. Configurações > Configurações adicionais > Opções do desenvolvedor.
4. Ligue "Depuração USB".
5. Ligue também "Depuração USB (Configurações de segurança)".

O item 5 é o que deixa o PC tocar e digitar no celular. Sem ele, o agente vê a tela mas cada toque falha com um erro de INJECT_EVENTS. Para ligar, o Xiaomi pede login na conta Mi e, em alguns modelos, um chip no celular. Ele mostra um aviso com contagem regressiva antes de deixar confirmar.

## Motorola, Google Pixel e Android puro

1. Configurações > Sobre o telefone.
2. Toque 7 vezes em "Número da versão".
3. Configurações > Sistema > Opções do desenvolvedor.
4. Ligue "Depuração USB".

No Pixel, se o Windows não reconhece o celular, instale o Google USB Driver.

## Outras marcas

Use a busca das Configurações. Procure "número da versão" ou "compilação" para achar onde tocar 7 vezes, e depois "depuração USB".

## O aviso "Permitir depuração USB?"

Na primeira vez que o celular se liga a este PC com a depuração ligada, ele mostra a impressão digital da chave do PC e pergunta se você permite. Marque "Sempre permitir deste computador" e toque em Permitir.

Esse aviso é a trava do celular: só um PC que você autorizou manda comandos. Se ele não aparece, tire e ponha o cabo, ou desligue e ligue a Depuração USB.

Do Android 11 em diante, o celular esquece um PC que ficou uns dias sem se ligar, e o aviso volta. Se isso incomoda, as Opções do desenvolvedor têm "Desativar tempo limite de autorização do adb". Deixar ligado é um pouco menos seguro: a autorização deste PC não expira mais.

## Deixar a tela acesa

O agente só usa o celular com a tela acesa e desbloqueada. Em Opções do desenvolvedor, ligue "Permanecer ativo": a tela não apaga enquanto o celular carrega, e no cabo ele está sempre carregando.

Se o celular tem PIN, senha ou digital na tela de bloqueio, o agente para com `[bloqueado]` quando a tela bloqueia. Ele nunca digita o PIN. Só você desbloqueia.

## Sem cabo: depuração sem fio

Do Android 11 em diante, dá para usar o celular pelo Wi-Fi. O PC e o celular precisam estar na mesma rede.

1. Ligue o celular no cabo uma vez e permita o PC, como acima.
2. Em Opções do desenvolvedor, ligue "Depuração sem fio" e confirme a rede.
3. Rode `install.cmd -AddPhone` e responda sim quando ele perguntar do Wi-Fi.

O celular anuncia a depuração sem fio na rede, e o servidor se liga a ele sozinho quando o cabo sai. Um celular que já permitiu o PC pelo cabo costuma aceitar pelo Wi-Fi sem mais nada. Se ele recusar, o instalador pede para parear: em "Depuração sem fio", toque em "Parear dispositivo com código de pareamento" e digite no instalador o IP, a porta e o código que aparecem.

O Android desliga a depuração sem fio quando o celular muda de rede, e às vezes ao reiniciar. Se o Wi-Fi parar de funcionar, ligue de novo.

Na primeira vez, o Windows pode perguntar se o adb pode usar a rede. Permita nas redes privadas. É assim que o PC ouve o anúncio do celular.

Um cuidado: enquanto a depuração sem fio está ligada, todo aparelho da mesma rede vê o anúncio do celular, com o serial, e consegue chegar na porta dele. Só entra quem tem uma chave autorizada, mas quem tiver a chave deste PC (`%USERPROFILE%\.android\adbkey`) e estiver na rede controla o celular inteiro. Use em rede de casa e desligue quando não precisar.

## Driver USB no Windows

No Gerenciador de Dispositivos, um celular pronto aparece como "ADB Interface" ou "Android Composite ADB Interface". Se ele aparece com um ponto de exclamação, ou só como aparelho de mídia, falta o driver do fabricante. O Windows Update costuma achar sozinho. Se não achar, os links estão nas seções de cada marca acima.

## Desfazer

Para tirar o acesso deste PC ao celular: em Opções do desenvolvedor, toque em "Revogar autorizações de depuração USB" e desligue a Depuração USB e a Depuração sem fio. Para esconder de novo as Opções do desenvolvedor, desligue a chave no topo desse menu.
