export default {
  skills: {
    description: "Gerencie os prompts salvos neste servidor. Requer a permissão Gerenciar Servidor.",
    manage: {
      description: "Veja, adicione, edite ou remova habilidades deste servidor.",
      title:
        "[Habilidades do servidor](https://docs.tomoribot.app/pt-BR/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "Escolha uma habilidade para ver uma prévia do prompt ou adicione uma nova.",
      full: "Escolha uma habilidade para ver uma prévia do prompt. Remova uma para dar lugar a outra.",
      empty: "Adicione uma habilidade para os membros executarem com `/skill`.",
      add: "+ Adicionar habilidade",
      manual: "Só para uso manual com `/skill`.",
      unchanged: "Esta habilidade já tem essas configurações.",
      stale: "A lista mudou ou o formulário expirou. Escolha a habilidade de novo.",
      unavailable: "Não consegui carregar as habilidades deste servidor. Tente novamente.",
      retry: "Tentar Novamente",
    },
    add: {
      title: "Adicionar habilidade",
    },
    edit: {
      title: "Editar habilidade",
    },
    remove: {
      title: "Remover habilidade",
      confirm_title: "Remover `{name}`?",
      confirm_description:
        "Todos neste servidor vão perder o acesso a esta habilidade. Você pode restaurá-la com um arquivo de configuração exportado que a inclua.",
      cancel: "Cancelar",
      success_title: "Habilidade removida",
      success_description:
        "Removi `{name}`. Para restaurar a habilidade, importe um arquivo de configuração exportado que a inclua.",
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
    limit_description: "Este servidor aceita até {limit} habilidades. Remova uma antes de adicionar outra.",
    duplicate_title: "Nome já em uso",
    duplicate_description: "Escolha outro nome ou edite a habilidade existente.",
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
      fact_check: {
        name: "Checagem de fatos",
        prompt:
          "Verifique a afirmação abaixo ou, se o campo estiver em branco, a afirmação factual mais recente na conversa. Pesquise na web primeiro, se puder. Diga se ela é precisa, enganosa ou falsa, explique o motivo em poucas frases e informe o seu nível de confiança. Não saia do personagem.\n\n{input}",
      },
    },
  },
};
