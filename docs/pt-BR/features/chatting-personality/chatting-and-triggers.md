---
title: "Bate-papo & Gatilhos"
sidebar:
  order: 1
---

TomoriBot responde quando convocado.

## Como Acioná-la
<!-- anchor: how-to-trigger-her -->

Por padrão, ela responde quando você:

- **Mencione ela**: `@TomoriBot`
- **Responder** com `@ ON` a uma mensagem da conta do bot, ou responder à mensagem de webhook de uma persona
- **Use uma palavra-gatilho**: qualquer palavra-gatilho registrada em qualquer lugar da mensagem
- **Use `/respond`**: solicite uma resposta manualmente
- **Use `/skill`** para executar um prompt salvo do servidor

Responder com `@ OFF` só a mantém em silêncio em mensagens da conta do bot. Personas alter e postagens de sprites são enviadas por meio de um webhook, e o Discord não informa a configuração `@ ON`/`@ OFF` para mensagens de webhook, portanto qualquer resposta a elas aciona essa persona. Comece a resposta com `!` para responder sem acionar ninguém.

Em um DM, envie uma mensagem diretamente, sem qualquer palavra-gatilho ou menção.

### Controles de resposta

Os gerentes de servidor podem ativar Tentar Novamente e Continuar em `/config` > `Comportamento` > `Comportamento de Gatilho` > `Controles de Resposta`. O membro que solicitou a resposta pode usar qualquer uma das ações. Novas mensagens no canal ocultam a linha abaixo da resposta. Excluir essas mensagens traz a linha de volta se a mesma resposta continuar sendo a última. Um Tentar Novamente ou Continuar aceito, uma nova resposta de persona ou `/refresh` desativa a linha definitivamente.

- `↻` refaz a resposta inteira, excluindo-a e pedindo para a mesma persona responder novamente. O bot precisa de `Gerenciar mensagens` para excluir respostas enviadas pela própria conta.
- `→` pede para a mesma persona continuar em uma nova mensagem.
- `Secundário Usado` mostra qual modelo respondeu e por que as tentativas anteriores falharam. Qualquer pessoa que consiga ver a linha pode abrir os detalhes, e a linha permanece visível. Membros com `Gerenciar Servidor` também veem o erro completo de cada modelo do servidor que falhou, e somente você vê o erro completo do seu provedor pessoal. O botão pode aparecer mesmo quando Tentar Novamente e Continuar estão desativados.

### Interrompendo uma resposta

Enquanto ela responde a você, envie uma mensagem que contenha apenas uma expressão de parada, como `stop`, `wait`, `that's enough` ou `もういいよ`. Você pode adicionar o nome dela ou mencioná-la, como em `Tomori, stop`. Ela para sem responder e descarta as respostas na fila do canal, assim como `/kill`. Se estiver gerando imagem, vídeo ou áudio, ela publica o mesmo aviso de cobrança exibido por `/kill`. Apenas a pessoa a quem ela responde pode interrompê-la dessa forma.

Uma mensagem mais longa, como `wait, I meant tomorrow`, não a interrompe. Ela considera a mensagem parte da conversa ao responder. Mensagens retransmitidas pelo Matrix ou por um bot proxy como o PluralKit não podem interromper uma resposta; use `/kill` nesses casos.

### Gerenciando Palavras-Gatilho
<!-- anchor: managing-trigger-words -->

Os gerentes de servidor usam `/config` > `Persona` > `Gatilhos` para adicionar ou remover palavras-gatilho para uma persona. A seção Restrições de acesso mostra quais canais e cargos podem acionar a persona selecionada.
Altere esses limites em `/config` > `Comportamento` > [Acesso aos Gatilhos](/features/setup-administration/server-moderation/#trigger-access).

Cada palavra-gatilho pertence a uma única persona no servidor. Um alter pode usar uma palavra-gatilho padrão, como `tomori`, se nenhuma outra persona a estiver usando.

Se você mudar apenas as palavras-gatilho, a persona continuará recebendo as atualizações do personagem. O servidor mantém a lista que você salvou, mesmo que você remova todas as palavras ou que as palavras do preset mudem.

## Habilidades do servidor
<!-- anchor: server-skills -->

Qualquer pessoa no servidor pode usar `/skill`. Escolha uma habilidade, opcionalmente escolha uma persona e preencha `input` se quiser passar um assunto ou texto para a habilidade. Por exemplo, experimente `/skill skill:Opinião polêmica input:abacaxi na pizza` com duas personas diferentes.
A habilidade orienta uma resposta pública no canal atual. As mesmas regras de canal, restrições de persona, tempos de recarga e cotas de `/respond` também se aplicam aqui.

Por padrão, todos no canal veem um aviso quando alguém executa `/respond` ou `/skill`.
Em `/config`, abra **Comportamento** > **Comportamento de Avisos** > **Editar Visibilidade de Avisos** e desmarque **Avisos de /respond e /skill** para mostrar o aviso apenas para quem executou o comando. A resposta da persona continua pública. Quando uma persona escolhe uma habilidade por conta própria, não há um aviso de início separado.

Novos servidores já vêm com **Me põe a par**, **Explica como se eu tivesse cinco anos**, **Advogado do diabo** e **Checagem de fatos**.
Você pode editar ou remover qualquer uma delas.

Se você tem a permissão `Gerenciar Servidor`, use `/skills manage` para ver uma prévia dos prompts salvos e gerenciar até 50 habilidades, incluindo as iniciais.

- Escolha `+ Adicionar habilidade` no menu e dê à habilidade um nome único e um prompt. Por exemplo, dê o nome **Tradutor** e digite `Traduza {input} para o inglês. Preserve o tom original.` Executar `/skill skill:Tradutor input:bonjour` coloca `bonjour` onde você escreveu `{input}`. Se você deixar `input` em branco, o marcador fica vazio. Se o prompt não tiver marcador, o texto de `input` vai depois do prompt.
- Deixe `Quando usar` em branco para usar a habilidade só com `/skill`. Preencha esse campo para deixar a persona escolhê-la durante uma resposta, por exemplo, `Quando alguém pedir uma tradução para o inglês.` Isso requer um modelo com ferramentas ativadas. O [Modo de Ferramenta Deliberada](/features/capabilities/tools-and-extensions/deliberate-tool-mode/) pode restringir ainda mais quando a ferramenta fica disponível. Uma resposta pode usar apenas uma habilidade.
- Ao clicar em `Remover habilidade`, você precisa confirmar que quer remover a habilidade selecionada para todos no servidor. Para restaurá-la depois, importe um arquivo de configuração exportado que a inclua.

Cada prompt e cada `input` pode ter até 2.000 caracteres. Se você repetir `{input}`, o prompt preenchido precisa caber em 4.000 caracteres. Não coloque segredos nas habilidades nem no `input`. O modelo recebe as instruções e pode incluí-las na resposta.

## Expressões & Reações
<!-- anchor: expressions--reactions -->

Ao responder, ela pode usar emojis, figurinhas e reações de emoji personalizados do servidor:

- Emojis personalizados aparecem naturalmente em conversas com a sintaxe `:name:`.
- Ela pode enviar um figurinha por resposta, como uma mensagem própria antes, entre ou depois do texto.
- Os gerentes de servidor podem adicionar [expressões personalizadas](/pt-BR/features/chatting-personality/behavior-tweaking/#expressions) com `/expressions manage`: GIFs de reação, piadas de imagem ou links para qualquer site.
- Execute `/expressions initialize` para que ela saiba quando cada emoji e figurinha do servidor cabe.

## Canais de Roleplay
<!-- anchor: roleplay-channels -->

Os canais de roleplay suprimem emojis personalizados e mensagens de figurinhas em suas respostas. Os membros também podem usar `/tool delete turn` em canais de RPG para excluir seu último turno sem precisar da permissão Gerenciar Servidor.

Configure canais de roleplay em `/config` > `Canais` > Regras de Canal.

## Consciência Situacional

Sempre que ela responde, ela recebe um contexto descrevendo onde e quando a conversa está acontecendo:

- **Local**: o nome do servidor, nome do canal ou se o chat é uma mensagem direta.
- **Hora**: hora local do servidor e hora do dia em `/config` > `Comportamento` > `Comportamento Geral`, além de relógios locais para usuários que definiram um fuso horário em `/personal config`.
- **Participantes**: nomes de exibição, identificadores de menção, tags de aparência e lembretes pendentes.
- **Atividade Discord**: o que os participantes estão tocando, transmitindo, ouvindo no momento (como faixas do Spotify) ou seu status personalizado.

O status da atividade requer a intenção `Guild Presences` de Discord e respeita a privacidade do usuário (`/personal config`). Os usuários que aumentam suas configurações de privacidade não são incluídos no contexto de presença.

## Gatilho Automático (Bate-papo Sem as Mãos)

O acionamento automático permite que TomoriBot participe de conversas sem ser mencionado diretamente:

- `/config` > `Canais` > `Gatilho Automático` (ou `/server autotrigger channels`): escolha os canais onde ela responde de forma autônoma.
- `/config` > `Canais` > `Gatilho Automático` (ou `/server autotrigger threshold`): defina quantas mensagens devem ser acumuladas antes que ela entre na conversa.
- `/config` > `Comportamento` > `Comportamento de Gatilho`: configure gatilhos aleatórios baseados em temporizador para um canal.

Use o acionamento automático em canais casuais dedicados onde você deseja que o bot participe naturalmente.

## Modo de Gatilho Deliberado
<!-- anchor: deliberate-trigger-mode -->

Se o nome de uma pessoa for usado com frequência em conversas regulares, palavras simples podem ativá-la acidentalmente. O modo de gatilho deliberado (DTM) evita a ativação acidental, ignorando palavras de gatilho sem adornos.

Quando DTM está ativo:

- `@{trigger}` (a palavra-gatilho prefixada com `@`) aciona uma resposta
- Discord menciona que `@TomoriBot` ainda aciona uma resposta
- [Respostas que a acionam](#how-to-trigger-her) ainda funcionam
- `/respond` ainda funciona
- Palavras-gatilho simples sem `@` não a ativam mais

### Controle do Servidor e Pessoal

- `/server dtm`: gerenciadores de servidores alternam o padrão do servidor.
- `/personal config`: membros individuais substituem a configuração de suas próprias mensagens:
  - `off`: sempre permita palavras-gatilho simples
  - `follow`: siga a configuração do servidor
  - `on`: sempre requer invocação deliberada

Em `/help`, escolha `Comportamento` e depois `Modo de Gatilho Deliberado` para o resumo Discord.

:::note
O modo de gatilho deliberado (esta página) controla quando ela responde. O Modo Ferramenta Deliberada controla quais ferramentas são apresentadas ao modelo em um turno. Ambos são abreviados como "DTM" em Discord; consulte [Ferramentas e Extensões](/features/capabilities/tools-and-extensions/deliberate-tool-mode/).
:::
