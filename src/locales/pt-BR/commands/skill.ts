export default {
  skill: {
    description: "Aplique uma habilidade salva no servidor à conversa recente.",
    skill_description: "Escolha uma habilidade salva neste servidor ou digite o nome completo dela.",
    choice_separator: ": ",
    persona_description: "Escolha uma persona ou deixe em branco para que eu escolha automaticamente.",
    input_description: "Forneça um texto para a habilidade ou instruções extras para esta resposta.",
    input_required_title: "Esta habilidade precisa de um texto",
    input_required_description: "Use `/skill` de novo e digite um texto no campo `input`.",
    prompt_too_long_title: "O prompt da habilidade ficou longo demais",
    prompt_too_long_description:
      "Tente um texto mais curto. O prompt salvo repete seu texto e o resultado passa de 4.000 caracteres.",
    success_title: "Habilidade iniciada",
    success_description: "Estou aplicando **{skill}** à conversa recente.",
    no_messages_description: "Envie uma mensagem neste canal antes de usar `/skill`.",
    cooldown_active:
      "Aguarde **{seconds}** segundos para usar `/skill` de novo. O mesmo tempo de recarga vale para mensagens.",
    channel_not_whitelisted: "Você só pode usar `/skill` em canais que o servidor libera para seus cargos.",
    persona_access_blocked:
      "Com sua lista de permissões e suas configurações de destaque pessoal, nenhuma persona está disponível para `/skill` neste canal.",
    persona_blocked_description:
      "{bot} bloqueou você, então `/skill` não pode fazer {bot} responder agora. O bloqueio termina {time}.",
  },
};
