export default {
  skill: {
    description: "Aplica una habilidad guardada en el servidor a la conversación reciente.",
    skill_description: "Elige una habilidad guardada en este servidor o escribe su nombre completo.",
    choice_separator: ": ",
    persona_description: "Elige una persona o deja el campo en blanco para que se seleccione automáticamente.",
    input_description: "Escribe el texto que usará la habilidad o añade instrucciones para esta respuesta.",
    input_required_title: "Esta habilidad necesita que escribas algo",
    input_required_description: "Vuelve a ejecutar `/skill` y escribe algo en el campo `input`.",
    prompt_too_long_title: "El prompt de la habilidad es demasiado largo",
    prompt_too_long_description:
      "Prueba con un texto más corto. El prompt guardado usa tu texto varias veces y el resultado supera los 4000 caracteres.",
    success_title: "Habilidad en curso",
    success_description: "Estoy aplicando **{skill}** a la conversación reciente.",
    no_messages_description: "Envía un mensaje en este canal antes de ejecutar `/skill`.",
    cooldown_active:
      "Espera **{seconds}** segundos antes de volver a usar `/skill`. Este enfriamiento también se aplica a los mensajes.",
    channel_not_whitelisted: "Solo puedes usar `/skill` en los canales que el servidor permite para tus roles.",
    persona_access_blocked:
      "La lista blanca y tu configuración de enfoque personal no dejan ninguna persona disponible para `/skill` en este canal.",
    persona_blocked_description:
      "{bot} te bloqueó, así que `/skill` no puede hacer que {bot} responda ahora mismo. El bloqueo se levanta {time}.",
  },
};
