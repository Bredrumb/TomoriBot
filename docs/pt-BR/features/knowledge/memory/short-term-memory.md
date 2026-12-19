---
title: "Memória de curto prazo"
sidebar:
  order: 5
aiGenerated: false
---

A TomoriBot lê mensagens recentes no canal ativo. A memória de curto prazo (STM) expande isso ao manter um contexto de trabalho temporário:

- **Contexto do canal:** Reforça o tópico ou a situação em andamento no canal atual.
- **Contexto entre canais:** Recorda conversas recentes de outros canais, e entre servidores quando a recordação entre servidores estiver ativada.

A TomoriBot mantém memória de curto prazo das conversas das quais participa. A configuração do servidor ativa resumos automáticos por padrão, com um resumo a cada 10 respostas. O resumo é gerado em segundo plano, em uma solicitação separada ao mesmo modelo, sem atrasar a resposta. A solicitação adicional é cobrada da mesma chave de API usada na resposta, inclusive sua chave pessoal, se você usou uma.

As respostas faladas usam o histórico recente da chamada. Elas contribuem para a memória de curto prazo do canal de voz em conversas posteriores por texto e atualizam o resumo com metade da frequência das respostas digitadas.

Os resumos automáticos funcionam com o uso de ferramentas desativado e com modelos que não podem chamá-las. O provedor precisa oferecer suporte a resumos de conversa. O NovelAI ainda pode recordar a memória de curto prazo e usar resumos editados manualmente.

A memória de curto prazo expira após um período de inatividade. Se você optar por não participar em `/personal config`, suas mensagens serão excluídas dela.

A memória de curto prazo recente e a memória que carrega o conteúdo de outros canais ficam logo acima dos quatro turnos de fala mais recentes. A memória mais antiga deste canal permanece acima da conversa na configuração padrão. Uma profundidade configurada menor pode manter o conteúdo mais próximo da mensagem mais recente. Veja [Por Dentro do Prompt](/features/knowledge/inside-the-prompt/) para a disposição completa.

## Exemplo entre canais

- **Canais públicos:** Você discute uma recomendação de álbum com a TomoriBot em `#music`. Alguns minutos depois em `#general`, você pergunta qual álbum ela sugeriu. Como ela respondeu em `#music`, ela recorda esse contexto em `#general`.
- **Canais privados:** Por padrão, a STM de um canal privado permanece nele. Isso se aplica a resumos, campos de memória e mensagens brutas recentes, incluindo a recordação em outro canal privado. Canais privados ainda recordam a STM de canais públicos.

Canais que restringem a visualização por meio de permissões do Discord são privados automaticamente. Tópicos privados e tópicos dentro de canais privados também são privados. Administradores podem marcar canais de texto públicos como privados em `/config` > `Canais` > `Regras de Canal`.

`Compartilhamento de STM de Canais Privados` nesse painel fica `Bloqueado` por padrão. Escolher `Permitido` permite que a STM saia de canais privados e pode expor conversas privadas em outros lugares. Essa configuração nunca ativa logs de pensamento ou ferramentas multicanal direcionadas a canais privados. Sua adesão à recordação entre servidores ainda é necessária para a recordação entre servidores diferentes, e o servidor de origem controla se a STM de seus canais privados pode sair.

## Gerenciando a memória de curto prazo
<!-- anchor: managing-short-term-memory -->

Abra `/memories` > `Curto Prazo` no canal que você deseja editar. Selecione uma persona e escolha
`Editar Memória de Curto Prazo` para adicionar ou corrigir o resumo ou os campos individuais de memória.
Você também pode abrir o mesmo editor em `/config` > `Persona` > `Memórias`. A edição exige a permissão
Gerenciar Servidor em um servidor. Você pode editar sua própria conversa por DM.

A lista abaixo do editor permite que gerentes do servidor revisem ou limpem entradas ativas entre canais.
Quem gerencia o servidor pode mudar a frequência dos resumos, definir instruções próprias para a geração
ou desativar os resumos automáticos em `/config` > `Comportamento` > `Memória Avançada`.
`/refresh` limpa a memória do canal atual.

Use `{@userId}` em um resumo ou categoria para inserir o apelido atual específico da persona dessa pessoa
quando a TomoriBot o recordar. Consulte [Macros de Prompt](/features/prompt-macros/#refer-to-a-specific-discord-user).
