---
title: "Converse em uma chamada"
sidebar:
  order: 2
aiGenerated: true
---

Quando a TomoriBot estiver no seu canal de voz, é só falar. Ela ouve todo mundo, decide quando
responder e pode pesquisar na web, ler mensagens em canais ou criar lembretes enquanto vocês
conversam. Conclua a [configuração](/features/capabilities/voice-chat/setup/) primeiro.

## Inicie, mova ou encerre uma chamada
<!-- anchor: start-move-or-end-a-call -->

Execute `/voice join` e escolha um modo em `mode`. Permaneça no canal de voz até o fim da
preparação. Preparar modelos hospedados pode consumir cota ou créditos do provedor.

| Opção | O que faz |
|---|---|
| `mode` | `Padrão (mais lento, mas tem acesso à busca na web e outros recursos)` pode usar ferramentas. `Mínimo (mais rápido, mas sem ferramentas)` não usa ferramentas nem busca em documentos do servidor. `Live (Gemini, uma pessoa)` inicia o [Gemini Live](/features/capabilities/voice-chat/gemini-live/). |
| `channel` | Envia a TomoriBot para outro canal de voz ou move uma chamada em andamento. |
| `persona` | Escolha um alter na lista ou digite o nome completo dele. Deixe o campo em branco para iniciar a chamada com a persona principal. |
| `stay` | `true` mantém a TomoriBot conectada depois que todo mundo sai. Caso contrário, ela sai após cinco minutos com apenas bots no canal. |
| `nudges` | `false` impede que ela puxe assunto por conta própria. |
| `whitelist_bot` | Permite que outra conta da TomoriBot participe da conversa. |
| `diagnostics` | Publica um [relatório de latência](/features/capabilities/voice-chat/troubleshooting/#latency-report) quando a chamada termina. |

Quando você chama um alter, o Discord continua mostrando o nome e o avatar da persona principal
no canal de voz. Você mantém a mesma persona ao mover a chamada ou reiniciar a conversa.
Para trocar de persona, execute `/voice leave` e inicie outra chamada.

Ao mover a chamada, a TomoriBot mantém `stay`, `nudges` e `diagnostics` como estão, a menos
que você altere essas opções, e leva a conversa recente para o novo canal. Com a privacidade
em `Nenhum`, a saudação dela pode mencionar uma atividade que você compartilha no Discord, como
a faixa que está ouvindo no Spotify. Ela pula a saudação se não houver nenhuma pessoa ouvindo.

Use `/voice leave` para encerrar a chamada ou peça que ela desligue. Qualquer participante pode
mover ou encerrar a chamada. Quem modera o servidor e tem a permissão `Mover membros` ou
`Gerenciar servidor` pode fazer isso de fora da chamada. Desconectar a TomoriBot pelo Discord
também encerra a chamada. Depois de uma breve queda na conexão, ela retoma a conversa de onde
parou.

## Fale com a TomoriBot
<!-- anchor: talk-with-her -->

- **A sós.** Fale sem usar uma palavra-gatilho. Se precisar de mais tempo para pensar, diga "hold on" ou "ちょっと待って".
- **Em grupo.** Ela acompanha a conversa, decide quando responder e tende a ficar em silêncio
  quando tem dúvidas. Essa decisão pode consumir créditos de texto mesmo quando ela fica em silêncio.
- **Para chamar a atenção dela** ou pedir que use uma ferramenta no modo
  `Padrão (mais lento, mas tem acesso à busca na web e outros recursos)`, diga o nome dela no
  começo ou no fim da fala, como em "Mirri, o que você acha?". Você pode continuar sem repetir o
  nome por cerca de seis segundos após ela responder.
- **Interrompa** a fala dela a qualquer momento. Para isso, fale ou digite com `/voice say`
  de dentro da chamada.

Ela cumprimenta quem entra e percebe quando alguém sai.

Se o tempo de recarga do chat do servidor bloquear você, um aviso no chat do canal de voz diz
quando tentar de novo e some depois do tempo de recarga. Em chamadas em grupo, ele mostra seu nome
de exibição sem marcar você. Com `/voice say`, ele aparece na resposta privada do comando.

### Assuntos espontâneos
<!-- anchor: spontaneous-topics -->

Durante uma pausa, ela pode puxar assunto. Qualquer pessoa pode responder sem dizer o nome dela.
Diga "be quiet" para ela parar até você voltar a falar com ela ou use `nudges:false` para toda
a chamada. A [`Loquacidade`](/features/chatting-personality/natural-nudges/) define com que
frequência ela puxa assunto. `Silenciosa` desativa esse comportamento. Isso pode consumir créditos
de texto e fala de quem está ouvindo.

### Duas contas da TomoriBot na mesma chamada
<!-- anchor: two-tomoribots-in-one-call -->

Execute `/voice join` em cada bot e selecione o outro em `whitelist_bot`. Dê nomes diferentes
a elas para chamar uma de cada vez. Elas se revezam nas perguntas abertas e podem responder uma
à outra até quatro vezes antes de esperar você falar. Diga "guys, stop" ou "二人とも待って" para
pausar a conversa entre elas e "go on" para deixá-las continuar.

## Fale por um canal de texto
<!-- anchor: talk-from-a-text-channel -->

Nas chamadas em modo Padrão ou Mínimo, responda à persona ou use as palavras-gatilho dela em
qualquer canal de texto. Uma menção direta ao bot chama a persona principal, mesmo durante uma
chamada com um alter. A persona na chamada responde em voz alta e pode ver as imagens da sua
mensagem se o modelo dela for compatível. Se o áudio não puder ser reproduzido, ela responde por texto.

Sem estar em nenhum canal de voz, você pode pedir que ela passe um recado, como em "Mirri, avise
ao pessoal da chamada que o jantar está pronto". Isso exige `Mensagens Multicanal` e as permissões
para entrar e falar naquele canal.

## Peça que ela faça algo
<!-- anchor: ask-her-to-do-things -->

Você pode fazer os pedidos abaixo no modo `Padrão (mais lento, mas tem acesso à busca na web e outros recursos)`
com as ferramentas correspondentes ativadas.

- **Pesquisar.** "Mirri, como está o tempo em Tóquio?" Ela pode falar uma frase curta enquanto pesquisa.
- **Ler um canal.** "Mirri, acabei de postar uma foto de gato no canal geral." Ela lê até 10
  mensagens recentes. Ela só lê um canal privado quando todo mundo na chamada pode ler o canal.
- **Publicar uma mensagem.** "Mirri, manda um oi no canal geral." Isso funciona nos canais públicos
  onde tanto você quanto a TomoriBot podem publicar.
- **Criar um [lembrete](/features/capabilities/scheduled-tasks/).** Ela diz o lembrete em voz alta
  na hora marcada. Se você já tiver saído da chamada, o lembrete vai para o chat do canal de voz.
- **Usar os [MCPs](/features/capabilities/tools-and-extensions/mcp-servers/#mcps-in-voice-calls)
  do servidor.** "Mirri, qual é a próxima tarefa do nosso quadro?" Todo mundo na chamada ouve a
  resposta.

## Transcrições, privacidade e memória
<!-- anchor: transcripts-privacy-and-memory -->

Ative `Transcrições de Fala` em `/config` > `Comportamento` > `Comportamento de Avisos` para
mostrar o que todo mundo disse no chat do canal de voz. A opção fica desativada por padrão. Se você
ativá-la durante uma chamada, inicie outra chamada ou mude para outro canal para ver as transcrições.

Se alguém no canal estiver com a privacidade em `Completo`, a TomoriBot não entra. Ela sai
se alguém com essa opção entrar depois. A privacidade em `Parcial` permite a chamada. Saia do
canal de voz antes de alterar sua privacidade em `/personal config`.

As respostas faladas da TomoriBot entram na memória de curto prazo do canal de voz mesmo com as
transcrições desativadas. Quando a chamada termina, ela pode salvar
[memórias de longo prazo](/features/knowledge/memory/long-term-memory/) se o servidor permitir.
Para responder mais rápido, ela pula a etapa de raciocínio e usa apenas as suas memórias pessoais
nas respostas faladas.
