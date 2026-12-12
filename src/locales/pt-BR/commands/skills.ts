export default {
  skills: {
    description: "Gerencie os prompts salvos neste servidor. Requer a permissão Gerenciar Servidor.",
    add: {
      description: "Salve uma nova habilidade para este servidor.",
      title: "Adicionar habilidade",
    },
    edit: {
      description: "Altere o nome ou o prompt de uma habilidade ou defina quando posso usá-la.",
      skill_description: "Escolha a habilidade que quer editar.",
      title: "Editar habilidade",
    },
    remove: {
      description: "Escolha quais habilidades do servidor quer excluir.",
      title: "Remover habilidades",
      label: "Habilidades que quer manter",
      instructions: "Desmarque as habilidades que quer remover. Você pode rever a seleção antes de excluir.",
      confirm_title: "Excluir estas habilidades?",
      confirm_description:
        "Todos neste servidor vão perder o acesso a essas habilidades. Você pode restaurá-las com uma cópia exportada das configurações.\n\n{names}",
      confirm: "Excluir habilidades",
      cancel: "Cancelar",
      unchanged_title: "Nenhuma alteração",
      unchanged_description: "Você manteve todas as habilidades.",
      success_title: "Habilidades removidas",
      success_description:
        "Removi estas habilidades do servidor. Para restaurá-las, importe um arquivo de configuração que as inclua.\n\n{names}",
    },
    name: "Nome da habilidade",
    name_placeholder: "Tradutor",
    purpose: "Quando usar",
    purpose_description: "Diga quando posso escolher esta habilidade. Deixe em branco para usá-la só com /skill.",
    purpose_placeholder: "Quando alguém pedir uma tradução para o inglês.",
    prompt: "Prompt a executar",
    prompt_placeholder: "Traduza {input} para o inglês. Preserve o tom original.",
    hint: "Coloque `{input}` onde quiser inserir o texto de `/skill`. Por exemplo, se você digitar `bonjour`, o prompt `Traduza {input} para o inglês.` vira `Traduza bonjour para o inglês.`\n\nSe você não enviar um texto, `{input}` fica em branco. Se o prompt não tiver `{input}`, acrescento o texto que você enviar ao fim do prompt.",
    server_only_title: "Habilidades do servidor",
    server_only_description: "Use este comando em um servidor.",
    empty_title: "Ainda não há habilidades",
    empty_description: "Peça a alguém com a permissão Gerenciar Servidor para adicionar uma habilidade.",
    stale_title: "A lista de habilidades mudou",
    stale_description: "Use o comando de novo e escolha uma habilidade na lista atualizada.",
    invalid_title: "Confira sua habilidade",
    invalid_description:
      "Informe um nome e um prompt. O nome e a dica de uso devem ter uma linha cada. Nomes como `skill:123` são reservados.",
    limit_title: "Limite de habilidades atingido",
    limit_description:
      "Este servidor aceita até {limit} habilidades. Remova uma com `/skills remove` antes de adicionar outra.",
    duplicate_title: "Nome já em uso",
    duplicate_description: "Escolha outro nome ou atualize a habilidade com `/skills edit`.",
    saved_title: "Habilidade salva",
    saved_description: "Agora os membros podem executar `{name}` com `/skill`.",
    starters: {
      catch_up: {
        name: "Me põe a par",
        prompt:
          "Resuma a conversa recente em poucos tópicos curtos para quem chegou agora. Inclua o assunto principal, o que ficou decidido e o que ainda está em aberto. Use apenas o que você consegue ver neste canal.",
      },
      explain: {
        name: "Explica como se eu tivesse cinco anos",
        prompt:
          "Explique o assunto abaixo. Se o campo estiver em branco, explique o assunto da conversa atual. Use palavras do dia a dia, uma comparação com algo familiar e um exemplo concreto. Parta do princípio de que a pessoa nunca ouviu falar do assunto.\n\n{input}",
      },
      advocate: {
        name: "Advogado do diabo",
        prompt:
          "Questione o argumento central da discussão. Aponte a premissa mais frágil, apresente o contra-argumento mais forte que faça sentido e sugira como melhorar a ideia original. Não saia do personagem.",
      },
      settle: {
        name: "Desempata essa",
        prompt:
          "Considere os dois lados da discussão com imparcialidade. Dê seu veredito sem sair do personagem e explique o que mais pesou na decisão. Se não conseguir decidir, diga quais informações faltam.",
      },
      hot_take: {
        name: "Opinião polêmica",
        prompt:
          "Dê uma opinião surpreendente que combine com sua personalidade e defenda seu ponto de vista em poucas palavras. Use o assunto abaixo ou, se o campo estiver em branco, o da conversa atual.\n\n{input}",
      },
      previously: {
        name: "Nos capítulos anteriores...",
        prompt:
          "Recapitule os acontecimentos recentes como se estivesse narrando a abertura de um episódio de série. Termine com um momento de suspense baseado no que realmente aconteceu.",
      },
      twist: {
        name: "Reviravolta",
        prompt:
          "Introduza um acontecimento inesperado, mas plausível, na cena atual de roleplay. Mantenha a continuidade da história e deixe cada participante decidir como reagir.",
      },
      quest: {
        name: "Missão secundária",
        prompt:
          "Invente um desafio curto e divertido inspirado nesta conversa. Dê um título à missão, proponha um objetivo que o grupo possa tentar alcançar em conjunto e invente uma recompensa fictícia.",
      },
    },
  },
};
