export default {
  tool: {
    description: `Ações utilitárias para contexto de conversa, prompts e diagnósticos.`,
    estimate: {
      description: `Estimar uso e custos`,
      cost: {
        description: `Estimar custos de API para provedores de IA pagos`,
        title: `Custos Estimados de API`,
        embed_description: `Aqui estão custos estimados **MUITO APROXIMADOS** por gatilho em um canal do Discord ao usar provedores de IA pagos. Os custos são estimados usando exemplos de custos de **{provider}** (Entrada: {inputPrice}/M tokens, Saída: {outputPrice}/M tokens)`,
        current_context_description: `Custo estimado apenas para seu **contexto atual**. Tokens de entrada são medidos pela API do provedor usando sua configuração atual e histórico recente do canal no modelo **{model}** de **{provider}**. Tokens de saída permanecem estimados. Preços usados: Entrada {inputPrice}/M, Saída {outputPrice}/M.`,
        current_context_estimated_description: `Custo estimado apenas para seu **contexto atual**. **{provider}** (modelo **{model}**) não tem API de contagem de tokens ao vivo, então tokens de entrada são **aproximados pela contagem de caracteres** (~4 caracteres por token) na sua configuração atual e histórico recente. A precisão varia por idioma. Tokens de saída também são estimados. Preços usados: Entrada {inputPrice}/M, Saída {outputPrice}/M.`,
        current_input_title: `Tokens de Entrada Medidos (Contexto Atual)`,
        current_input_estimated_title: `Tokens de Entrada Estimados (Contexto Atual)`,
        current_input_value: `**Entrada:** {inputTokens} tokens\n**Custo apenas de entrada:** ~{inputCost} por gatilho`,
        current_output_typical_title: `Saída Estimada: Típica`,
        current_output_persona_average_title: `Saída Estimada: Média da Persona`,
        current_output_band_value: `**Estimativa de saída:** {outputTokens} tokens\n**Custo estimado de saída:** ~{outputCost} por gatilho`,
        average_total_cost_title: `Custo Total Médio Por Gatilho`,
        average_total_cost_value: `**Estimativa total:** {totalTokens} tokens\n~{costPerMessage} por gatilho (~{costPer100} por 100 gatilhos)`,
        current_footer: `Contagens de tokens de entrada são medidas pelo provedor apenas para provedores com suporte a contagem ao vivo. Contagens de tokens de saída são estimadas. A faixa "Média da Persona" combina as respostas de diálogo de exemplo da persona e turnos recentes da persona neste canal. Recorre a uma estimativa típica quando nenhuma fonte está disponível.`,
        current_estimated_footer: `Este provedor não tem API de contagem ao vivo, então os tokens de entrada são aproximados pela contagem de caracteres. Trate-os como um valor aproximado, especialmente para contextos com muito JSON ou em japonês. Contagens de tokens de saída também são estimadas. A faixa "Média da Persona" combina as respostas de diálogo de exemplo da persona e turnos recentes da persona neste canal. Recorre a uma estimativa típica quando nenhuma fonte está disponível.`,
        no_cost_provider_description: `O provedor atual não tem custos`,
        unavailable_description: `Estimativa de custo ao vivo não está disponível para o provedor atual (**{provider}**).`,
        live_estimate_failed_description: `Não consegui obter uma estimativa de custo ao vivo para **{model}**.`,
        fallback_notice_title: `Contagem Ao Vivo Indisponível`,
        fallback_notice_value: `A contagem de tokens ao vivo do provedor não pôde ser usada para sua configuração atual, então esta visualização é uma estimativa alternativa aproximada.`,
        minimum_scenario_title: `Cenário Mínimo (Uso Leve)`,
        minimum_scenario_value: `**Contexto:** 1 usuário com 0 memórias, 1 parágrafo de persona, conversas têm menos de uma frase por mensagem\n**Tokens:** {inputTokens} entrada + {outputTokens} saída`,
        average_scenario_title: `Cenário Médio (Uso Moderado)`,
        average_scenario_value: `**Contexto:** 3 usuários com 10 memórias cada, ~16 parágrafos de persona (inclui atributos e diálogos), conversas têm 1-2 frases por mensagem\n**Tokens:** {inputTokens} entrada + {outputTokens} saída`,
        maximum_scenario_title: `Cenário Máximo (Uso Intenso)`,
        maximum_scenario_value: `**Contexto:** 5 usuários com 25 memórias cada, ~31 parágrafos de persona (inclui atributos e diálogos), conversas têm 2 parágrafos por mensagem\n**Tokens:** {inputTokens} entrada + {outputTokens} saída`,
        breakdown_title: `O Que Afeta o Custo?`,
        breakdown_value: `**Tokens de entrada (contexto enviado à IA):**
- Parágrafos da persona (inclui atributos e diálogos de exemplo)
- Memórias do servidor e pessoais
- Ferramentas ativadas (se houver)
- Status de usuários e lembretes
- Histórico de conversa recente (inclui imagens, vídeos, figurinhas, emojis, embeds se o provedor suportar)
- Emojis do servidor (10 constantes)

**Tokens de saída (resposta da IA):**
- O tamanho da resposta varia pela complexidade da consulta
- Perguntas mais detalhadas = respostas mais longas = custo mais alto

**Dicas para reduzir custos:**
Eu tenho recursos integrados para ajudar a reduzir custos de abusadores ou spammers no seu servidor, mas aqui estão algumas dicas adicionais:
- Use menos parágrafos de persona (atributos e diálogos)
- Mantenha memórias concisas
- Use provedores de IA gratuitos (Google Gemini nível gratuito)
- Limite canais de gatilho automático`,
        footer: `Provedores gratuitos como Google Gemini (nível gratuito) e alguns modelos OpenRouter não têm custo! NovelAI oferece uso ilimitado com uma assinatura. Abra \`/help\` em Setup, depois Step 1: Get an API Key, para saber mais.`,
      },
    },
    delete: {
      description: `Excluir turnos ou outro conteúdo do canal.`,
      turn: {
        description: `Excluir o turno da última persona do canal.`,
        regenerate_description: `Se verdadeiro, acione a persona novamente após a exclusão.`,
        persona_description: `Persona cujo último turno será excluído. O padrão é a persona que falou por último.`,
        persona_not_found_title: `Persona Não Encontrada`,
        persona_not_found_description: `Essa persona não existe neste servidor. Escolha uma da lista.`,
        no_permission_title: `Permissão Negada`,
        no_permission_description: `Este comando requer a permissão Gerenciar Servidor ou deve ser usado em um canal de RP designado.`,
        already_running_title: `Já Excluindo`,
        already_running_description: `Uma exclusão já está em andamento para este canal. Por favor, aguarde.`,
        no_persona_found_title: `Nenhum Turno de Persona Encontrado`,
        no_persona_found_description: `Não foi possível encontrar um bloco contínuo de mensagens de persona no histórico recente.`,
        deleting_title: `⏳ Excluindo Turno`,
        deleting_description: `Excluindo {count} mensagem(ns) de **{persona_name}**...`,
        success_title: `✅ Turno Excluído`,
        success_description: `Excluiu {count} mensagem(ns) de **{persona_name}**.`,
        success_regenerate_description: `Excluiu {count} mensagem(ns) de **{persona_name}**. Acionando novamente...`,
        partial_title: `Exclusão Parcial`,
        partial_description: `Excluiu {deleted_count}/{total_count} mensagem(ns) de **{persona_name}**. Algumas mensagens não puderam ser excluídas.`,
        partial_no_manage_messages_description: `Excluiu {deleted_count}/{total_count} mensagem(ns) de **{persona_name}**. Não consegui excluir todas porque não tenho a permissão **Gerenciar Mensagens**.`,
        bot_no_delete_title: `Não é Possível Excluir Mensagens`,
        bot_no_delete_description: `Não tenho a permissão **Gerenciar Mensagens** neste canal, e também não consegui excluir nenhuma mensagem através do webhook alternativo. Por favor, conceda-me a permissão **Gerenciar Mensagens** ou certifique-se de que meu webhook está disponível.`,
        bot_failed_delete_description: `Encontrei um erro inesperado ao tentar excluir as mensagens.`,
      },
    },
    prompt: {
      description: `Inspecione os prompts que TomoriBot envia para o modelo.`,
      snapshot: {
        description: `Reconstrua o prompt atual de uma persona e exporte-o para um arquivo para depuração.`,
        persona_description: `Persona para gerar o snapshot. O padrão é a persona principal.`,
        format_description: `Formato de saída para o arquivo de snapshot.`,
        text_option: `Texto`,
        json_tools_option: `JSON com ferramentas`,
        json_option: `JSON sem ferramentas`,
        no_permission_title: `Permissão Negada`,
        no_permission_description: `Você precisa da permissão **Gerenciar Servidor**, ou o dono do servidor deve habilitar isso para os membros via \`/moderation\`.`,
        persona_not_found_title: `Persona Não Encontrada`,
        persona_not_found_description: `Essa persona não existe mais neste servidor. Escolha uma da lista.`,
        file_title: `Snapshot do Prompt`,
        file_description: `Aqui está o snapshot do prompt de **{persona_name}** ({format}).`,
        file_scope_note: `Reconstruí o prompt atual, então o provedor ainda pode reformatá-lo ou cortá-lo.`,
        file_roleplay_channel_note: `Este é um canal de roleplay, então emojis, figurinhas e expressões personalizadas estão desativados. Altere isso em \`/config\` > Canais > Regras de Canal.`,
        file_txt_headers_note: `O bloco de configuração e os cabeçalhos \`=== Section (/command) ===\` são notas para você, não texto do prompt. Seções **Untagged** vêm de uma predefinição ST personalizada.`,
        file_hint_try_json: `Execute novamente com um formato JSON para a solicitação bruta ou \`JSON with Tools\` para incluir as definições de ferramentas.`,
        file_hint_try_text: `Execute novamente com \`format: Text\` para facilitar a leitura.`,
        file_privacy_warning: `**Não compartilhe este arquivo.** Ele pode conter prompts do servidor, memórias e coisas privadas que você me contou.`,
        no_personas_title: `Nenhuma Persona Encontrada`,
        no_personas_description: `Nenhuma persona encontrada para este servidor.`,
        build_failed_title: `Falha no Snapshot`,
        build_failed_description: `Falha ao construir o snapshot do prompt. Por favor, tente novamente.`,
        guild_only_title: `Apenas no Servidor`,
        guild_only_description: `Este comando só pode ser usado em um canal de servidor.`,
        file_tools_filtering_note: `Com o modo de ferramenta deliberada ativo, as ferramentas são filtradas para o último turno visível, então um turno anterior pode ter mantido outras.`,
      },
    },

    visualize: {
      missing_permissions_title: `Permissões Ausentes`,
      missing_permissions_description: `Preciso de permissão para ver este canal, ler o histórico de mensagens, enviar mensagens e anexar arquivos antes de poder gerar uma imagem de cena aqui.`,
      cooldown_active: `Os gerentes deste servidor configuraram um tempo de recarga. Por favor, aguarde **{seconds}** segundos antes de usar \`/generate image\` no modo **Draw what's happening now** novamente. Este tempo de recarga é compartilhado com gatilhos de mensagem e outros comandos manuais.`,
      channel_not_whitelisted: `Este servidor tem restrições de lista de permissões ativas. \`/generate image\` no modo **Draw what's happening now** só pode ser usado em canais permitidos por membros com cargos permitidos, e apenas com personas permitidas neste canal.`,
      persona_access_blocked: `Suas permissões atuais e configurações de destaque pessoal não deixam nenhuma persona disponível para \`/generate image\` no modo **Draw what's happening now** neste canal.`,
      no_backend_title: `Nenhum Backend de Imagem Disponível`,
      no_backend_description:
        "Em **/config** ou **/personal config**, escolha um modelo em **Modelos** > **Trocar Modelos** > **Alterar modelos de imagem permitidos** ou informe o modelo no comando.",
      planner_unavailable_title: `Nenhum Modelo de Planejamento Disponível`,
      planner_unavailable_description: `Não consegui encontrar um modelo de saída estruturada para o provedor atual, então não posso planejar uma imagem de cena agora.`,
      planner_failed_title: `Falha no Planejamento de Cena`,
      planner_failed_description: `Não consegui transformar o contexto recente do canal em um plano de imagem: {error}`,
      success_title: `Imagem de Cena Postada`,
      success_description: `Eu planejei a cena a partir do contexto recente do canal e postei a imagem neste canal.`,
      modal: {
        title: `Imagem de Cena`,
        prompt_label: `Direção Extra (Opcional)`,
        prompt_description: `Adicione qualquer correção, humor ou detalhe que você quer na cena`,
        prompt_placeholder: `ex: foque na chuva, faça mais suave, mostre ambos claramente`,
        setting_label: `Predefinição de Cena`,
        setting_description: `Escolha o enquadramento/estilo para esta imagem de cena`,
        setting_storybeat_label: `Batida de História`,
        setting_storybeat_description: `Enquadramento cinematográfico amplo para a cena imediata`,
        setting_character_label: `Foco no Personagem`,
        setting_character_description: `Enquadramento mais próximo no personagem principal ou falante`,
        setting_snapshot_label: `Foto Quadrada`,
        setting_snapshot_description: `Composição quadrada equilibrada para o momento atual`,
        setting_vertical_label: `Papel de Parede de Celular`,
        setting_vertical_description: `Enquadramento vertical alto com silhueta mais forte`,
        persona_label: `Persona Remetente`,
        persona_description: `Escolha qual persona posta a imagem gerada`,
      },
    },
  },
};
