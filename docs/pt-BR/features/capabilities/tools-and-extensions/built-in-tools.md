---
title: "Ferramentas integradas"
sidebar:
  order: 0
---

As ferramentas dependem do provedor ativo e do modelo compatível com chamadas de ferramentas. Muitas são protegidas por um sinalizador de recurso (`/config` > Plugins > Ferramentas Disponíveis), uma permissão do Discord, uma capacidade do modelo ou uma chave de API opcional.

:::tip
Se um recurso parecer indisponível, pergunte a ela o motivo. Ela pode relatar os sinalizadores de recursos do servidor e se o modelo ativo oferece suporte a chamadas de ferramentas, o que geralmente aponta para a configuração a ser ajustada.
:::

| Ferramenta | Macro de prompt | Requer | O que faz |
|---|---|---|---|
| Revisar capacidades | `{capabilities_tool}` | - | Verifica as capacidades atuais do chat, comandos ou configurações antes de responder. |
| Criar / atualizar memória de longo prazo | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | Salva ou substitui um fato estável do servidor ou preferência do usuário. |
| Atualizar memória de curto prazo | `{short_term_memory_tool}` | - | Salva memória de trabalho temporária para o canal atual ou arco de história. |
| Criar / atualizar tarefa | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | Agenda ou edita lembretes e tarefas próprias (consulte [Tarefas agendadas](/features/capabilities/scheduled-tasks/)). |
| Mensagem entre canais | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + solicitante pode postar lá | Atua em outro canal ou tópico, com relatório opcional. |
| Criar tópico | `{create_thread_tool}` | `thread_creation_enabled` + permissões de tópico (as do solicitante também, para outro canal) | Abre um tópico público e envia sua mensagem inicial. |
| Rolar dados | - | `dice_rolling_enabled` | Rola dados publicamente e usa o resultado retornado no roleplay. |
| Selecionar figurinha | `{sticker_tool}` | `sticker_usage_enabled` | Adiciona uma figurinha correspondente do servidor ou expressão personalizada a uma resposta. |
| Gerenciar mensagem | `{manage_message_tool}` | `manage_message_enabled` | Fixa, edita ou exclui mensagens recentes (fixar requer `Gerenciar mensagens`). |
| Bloquear / desbloquear usuário | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | Silenciamento/bloqueio no escopo da persona para um usuário (não altera memórias). |
| Interagir com mensagem recente | `{message_interaction_tool}` | - | Reage ou envia uma resposta curta a uma mensagem recente. |
| Espiar foto de perfil | `{profile_picture_tool}` | modelo de visão ou `vision_llm` | Inspeciona o avatar de um usuário ou da persona. |
| Ler documento | `{document_tool}` | - | Extrai texto de um PDF ou arquivo de texto UTF-8: código-fonte (`.py`/`.ts`/`.rs`/…), `.json`, `.yaml`, `.md`, `.txt` e qualquer anexo não binário. |
| Revelar metadados da mensagem | `{message_metadata_tool}` | - | Anota turnos recentes com identificadores e carimbos de data/hora para direcionamento preciso. |
| Processar vídeo do YouTube | `{youtube_tool}` | modelo com suporte a vídeo | Analisa um link específico do YouTube sob demanda. |
| Visualizador de movimento | `{motion_viewer_tool}` | `motion_viewer_enabled` + suporte a imagens no modelo de chat ou um modelo de visão separado | Inspeciona um GIF animado ou amostra um vídeo anexado em imagens com marcação de tempo. |
| Analisar imagem | `{image_analysis_tool}` | `vision_llm` configurado | Delega a compreensão da imagem a um modelo de visão separado. |
| Gerar imagem / imagem de anime | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + provedor compatível | Gera ou edita imagens (consulte [Geração de mídia](/features/capabilities/media-generation/image-generation/)). |
| Busca de tags no Danbooru | `{tag_search_tool}` | `danbooru_enabled` | Converte nomes de personagens, apelidos e palpites em tags exatas do Danbooru (consulte [Busca de tags no Danbooru](/features/capabilities/tools-and-extensions/danbooru/)). |
| Busca de arte no Danbooru | `{booru_post_search_tool}` | `danbooru_enabled` | Envia até 4 imagens existentes do Danbooru para 1 ou 2 tags (consulte [Busca de arte e leitura de postagens](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)). |
| Leitura de postagens no Danbooru | - | `danbooru_enabled` | Lê as tags agrupadas de uma postagem do Danbooru a partir de seu ID ou link. |
| Gerar mensagem de voz | `{voice_message_tool}` | modelo de fala + voz da persona + `voice_message_enabled` | Envia uma resposta de voz falada no Discord. |

### Visualizador de movimento
<!-- anchor: motion-viewer -->

Anexe um GIF ou vídeo e pergunte à Tomori sobre o movimento. Modelos com suporte nativo a vídeo continuam recebendo vídeos normalmente. Nos demais casos, o Visualizador de movimento divide o vídeo em grades de quadros. Cada quadro mostra a marcação de tempo. As amostras não incluem áudio, e ações breves entre os quadros podem passar despercebidas.

Se o modelo de chat aceita imagens, ele recebe as amostras diretamente. Para um modelo somente de texto, escolha um modelo de visão em `/config` > `Modelos` > `Trocar Modelos`. Tomori envia os quadros e os horários ao modelo de visão em uma única solicitação e passa a descrição ao modelo de chat. Essa solicitação adicional pode gerar uma cobrança do provedor de visão. Sem suporte a imagens ou um modelo de visão, o Visualizador de movimento fica indisponível.

Com a permissão `Gerenciar Servidor`, abra `/config` > `Plugins` > `Visualizador de movimento` para ajustar as configurações de amostragem. Ative ou desative a ferramenta em `/config` > `Plugins` > `Ferramentas Disponíveis`.

| Configuração | Padrão | Efeito |
|---|---|---|
| Tamanho máximo do arquivo (MB) | Padrão do servidor de hospedagem (normalmente 25 MB) | Maior GIF ou vídeo que o visualizador abrirá. Deixe em branco para seguir o padrão do servidor de hospedagem ou informe um tamanho dentro do limite exibido. |
| Layout do GIF | `Quadros individuais` | Envia até 10 imagens estáticas com os horários de início e fim. Escolha `Grades` para usar o mesmo limite de imagens dos vídeos. |
| Maior dimensão da grade (pixels) | 1280 px | Dimensão máxima do lado mais longo de uma grade completa. |
| Quadros por grade | 9 | Número máximo de quadros por grade. Menos quadros deixam mais espaço para cada imagem. |
| Máximo de grades por arquivo | 2 | Limita quantas grades são enviadas ao modelo por anexo. |

O limite padrão permite até 18 quadros de vídeo. A 6 Mbps, 25 MB comportam cerca de 35 segundos, com uma amostra a cada 1,9 segundo. Uma gravação na mesma resolução pode ter outra taxa de bits e duração. Se o clipe exceder o limite, envie um trecho mais curto ou uma cópia menor. Imagens com dimensões muito grandes ou uma decodificação lenta também podem interromper o processamento.

### Blocos de prompt condicionais
<!-- anchor: conditional-prompt-blocks -->

Use [macros de ferramentas](/features/prompt-macros/#tool-macros) para inserir nomes de funções em
instruções salvas. Use [blocos condicionais](/features/prompt-macros/#conditional-prompt-blocks)
para incluir essas instruções apenas quando uma ferramenta ou capacidade estiver disponível.
