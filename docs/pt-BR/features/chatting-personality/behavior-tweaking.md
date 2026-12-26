---
title: "Ajuste de Comportamento"
sidebar:
  order: 3
---

Você pode ajustar o que a TomoriBot pode fazer e como ela gera respostas em `/config`, incluindo a página de permissões. Para personalidade, veja [Múltiplas personas](/pt-BR/features/chatting-personality/multiple-personas/); para conhecimento, veja [Memória](/pt-BR/features/knowledge/memory/long-term-memory/).

Com a permissão `Gerenciar servidor`, execute `/overrides` para ver quais canais e personas têm
configurações próprias. Abra `Modelos` e desmarque as substituições que quer remover. Em `Prompts`,
`Notas` ou `Comportamento`, escolha `Ver` para conferir o valor salvo e saber onde editá-lo em
`/config`. Remover um prompt ou uma nota apaga o texto salvo. Copie o que quiser guardar antes
de confirmar.

## Capacidades: O Que Ela Tem Permissão para Fazer
<!-- anchor: capabilities-what-shes-allowed-to-do -->

`/config` > `Plugins` controla ferramentas, adições de contexto e revisão opcional de respostas:

- **`Ferramentas Disponíveis`**: geração de imagens, uso de figurinhas, criação de tópicos, gerenciamento de mensagens, bloqueio de usuários, autoaprendizagem, mensagens de voz e muito mais. Cada alternância controla a ferramenta correspondente (consulte [Ferramentas e extensões](/features/capabilities/tools-and-extensions/built-in-tools/)), portanto, desativar o `Uso de Ferramenta` desativa todas elas de uma vez.
- **`Adições de Contexto`**: personalização, emojis nas respostas e reconhecimento de tempo. Eles adicionam informações ao prompt dela, para que continuem funcionando quando o `Uso de Ferramenta` estiver desativado.

O resumo automático da memória de curto prazo é alternado em `/config` > `Comportamento` > `Memória Avançada`. Quando um recurso está desativado, ela não pode executar essa ação, independentemente das solicitações do usuário.

## Revisão de respostas
<!-- anchor: response-drafting -->

Ative a `Revisão de respostas` durante o `/setup` ou em `/config` > `Plugins`. Ela vem desativada por padrão. Quem gerencia o servidor configura a revisão para todas as personas, inclusive para respostas na fila e cenas geradas. Suas DMs têm configurações próprias. Antes de a Tomori enviar a resposta, o revisor verifica se o rascunho combina com o jeito de falar do personagem e com a cena. Cada revisão leva mais tempo e consome mais tokens. O revisor pode pedir que a Tomori reescreva a resposta uma vez e depois confere a nova versão.

Em `/config`, escolha o modelo revisor, as instruções e o que ele pode ver. Em `Verificações de Regras`, o verificador integrado analisa o texto localmente em busca de repetições. Com a opção `Conversa recente` ativada, ele pode comparar o rascunho com as respostas recentes da mesma persona. O relatório pode aumentar o consumo de tokens da revisão. Só o revisor decide se um padrão prejudica a resposta. Escolha `Nenhum` para pular as verificações durante a revisão ou selecione um verificador de texto do espaço de trabalho para enviar os rascunhos a ele.

## Expressões
<!-- anchor: expressions -->

As expressões permitem que suas personas reajam com mais do que palavras. Ela pode usar os emojis e figurinhas do servidor, além de reações que você escolher: um GIF favorito, uma imagem de uma piada interna ou um link para qualquer site. Descreva quando cada expressão combina com a conversa, e ela a enviará no momento certo.

Membros com a permissão `Gerenciar servidor` podem abrir `/expressions manage` para navegar pelas abas `Emojis`, `Figurinhas` e `Personalizadas`.

### Emojis e figurinhas do servidor

Execute `/expressions initialize` para que ela aprenda quando usar cada emoji e figurinha. Os que forem adicionados depois aparecem como não inicializados em `/expressions manage` até você executar o comando novamente. Selecione um e escolha `Editar` para mudar sua descrição e emoção, ou `Limpar Informações` para apagá-las.

### Expressões personalizadas

Na aba `Personalizadas`, abra o menu e escolha `+ Adicionar expressão personalizada`. Dê um nome, uma descrição de quando usar, uma emoção e um link ou arquivo. Ela usa a descrição para decidir quando enviar a expressão, então seja específico: "quando o chat perder a linha" funciona melhor do que "engraçado".

O link pode apontar para qualquer coisa. Ela o publica como foi salvo, e o Discord mostra o conteúdo como faria com qualquer link: um GIF de um site como Tenor é reproduzido como GIF, um link de imagem mostra a imagem e um site mostra seu cartão de prévia. Isso permite usar links em piadas, como o site de um hospital quando o chat perder a linha. Os links precisam começar com `https://`.

Os arquivos podem ser PNG, JPEG, WebP, GIF ou MP4, de até 10 MB.

Um servidor pode comportar 20 arquivos e 40 links por padrão. Um link de anexo do Discord conta como um arquivo, porque ela guarda uma cópia antes que o link do Discord expire.

Todas as personas podem usar uma nova expressão personalizada. Para limitar o acesso a personas específicas, selecione a expressão e use `Adicionar Persona`. Remover a última persona da lista libera o acesso para todas novamente.

Ela não usa emojis, figurinhas ou expressões personalizadas do servidor em canais de roleplay. Para permitir seu uso em um canal, remova-o de `Canais de Roleplay` em `/config` > `Canais` > `Regras de Canal`.

### Como ela usa as expressões

Com o uso de figurinhas ativado em `/config` > `Plugins`, ela envia no máximo uma expressão por resposta, em uma mensagem própria antes, durante ou depois do texto. Ela não as usa em [canais de roleplay](#roleplay-channels). `/expressions manage` mostra quantas vezes as personas usaram cada expressão.

## Canais de Roleplay
<!-- anchor: roleplay-channels -->

Os canais de roleplay suprimem emojis personalizados e mensagens de figurinhas em suas respostas. Os membros também podem usar `/tool delete turn` em canais de RPG para excluir seu último turno sem precisar da permissão Gerenciar Servidor.

Configure canais de roleplay em `/config` > `Canais` > Regras de Canal.

## Ajuste de Geração
<!-- anchor: generation-tuning -->

- `/config` > `Modelos` > `Samplers de Texto e Parâmetros`: parâmetros de amostragem como temperatura e top-p. Temperatura mais alta produz mais variedade.
- `/config` > `Comportamento` > `Comportamento Geral`: humanizador de resposta. Mensagens Ritmo adiciona atrasos e pausas entre mensagens transmitidas. Ritmo e ambas as opções de divisão exigem streaming ao vivo; forçar minúsculas também funciona sem streaming. Estas configurações se aplicam a todo o servidor por padrão ou a uma persona individual. O `/setup` oferece os mesmos hábitos como quatro predefinições prontas.
- `/config` > `Comportamento` > `Comportamento Geral`: limite de histórico de mensagens. Aumente-o para um contexto de conversa mais profundo ou diminua-o para economizar tokens. Este é um limite máximo: o histórico recente cresce e depois descarta mensagens mais antigas em lotes. Veja [Por Dentro do Prompt](/features/knowledge/inside-the-prompt/) para as regras de janela e posicionamento.

## Prompt de Sistema
<!-- anchor: system-prompt -->

O prompt do sistema fica acima da persona e molda o `Comportamento Geral`:

- `/config` > `Comportamento` > `Comportamento Geral`: defina uma instrução de sistema personalizada (até 16.000 caracteres).
- `/config` > `Comportamento` > `Comportamento Geral`: escolha entre as predefinições de prompt do sistema. `Default + Image Generation Expert` adiciona orientações para tags de anime e trajes de personagens precisos ao prompt padrão (consulte [Busca de Tags](/features/capabilities/media-generation/image-generation/#tag-lookup)).
- `/config` > `Comportamento` > `Comportamento Geral`: redefinir para o padrão. A confirmação mostra o prompt anterior para que você possa restaurá-lo se for apagado acidentalmente.
- `/config` > `Comportamento` > `Comportamento Geral`: defina a `Nota de Contexto`, uma instrução do sistema colocada perto da última mensagem, na profundidade que você escolher. Use-a para lembretes que o modelo costuma esquecer em conversas longas.

Use [macros de prompt](/features/prompt-macros/) para inserir nomes ou
ferramentas disponíveis no prompt do sistema ou no preenchimento de resposta.

Quando uma [predefinição do SillyTavern](/features/integrations/sillytavern-support/) está ativa, ela controla o prompt do sistema. Desative a predefinição para editar novamente o prompt salvo do servidor.

## Saída Sem Censura
<!-- anchor: uncensored-output -->

TomoriBot não possui filtro de conteúdo próprio: ela não adiciona nenhuma camada de moderação ao modelo e responde com tudo o que o provedor gera. `/nsfw jailbreaks` não habilita recursos ocultos de bot; ele funciona com filtros do lado do provedor que são mais rígidos do que o desejado.

Alterna três técnicas independentes (todas desativadas por padrão):

- **Injeção imediata**: adiciona um bloco de instruções ao contexto para evitar recusas desnecessárias no modelo.
- **Espaços Unicode**: troca espaços normais por espaços Unicode semelhantes para que os filtros de palavras-chave não sejam acionados em frases, aplicadas tanto ao prompt quanto à resposta dela.
- **Sanitizar**: ofusca palavras confidenciais pelo mesmo motivo, tanto em solicitações quanto em respostas.

Nada disso muda o que o modelo pode fazer; eles apenas reduzem a frequência com que um filtro do provedor bloqueia a saída normal. Algumas dessas opções têm restrição de idade; consulte [Comandos com restrição de idade](/pt-BR/features/setup-administration/age-restricted-commands/).

## Aparência & Hora

- `/config` > `Persona` > `Identidade e Personalidade`: como ela se autodenomina.
- `/config` > `Comportamento` > `Comportamento Geral`: o fuso horário do servidor, usado para respostas com reconhecimento de tempo e tarefas agendadas.

---

Procurando controles administrativos e de custos (cotas, listas de permissões, BYOK) em vez de comportamento? Eles vivem em [Moderação de Servidor](/pt-BR/features/setup-administration/server-moderation/).
