export default {
  skills: {
    description: "Administra los prompts guardados del servidor. Se requiere el permiso Gestionar servidor.",
    add: {
      description: "Guarda una nueva habilidad para este servidor.",
      title: "Añadir habilidad",
    },
    edit: {
      description: "Cambia el nombre o el prompt de una habilidad, o indica cuándo puedo usarla.",
      skill_description: "Elige la habilidad que quieres editar.",
      title: "Editar habilidad",
    },
    remove: {
      description: "Elige las habilidades del servidor que quieres eliminar.",
      title: "Eliminar habilidades",
      label: "Habilidades que quieres conservar",
      instructions: "Desmarca las habilidades que quieras eliminar. Podrás revisar tu selección antes de borrarlas.",
      confirm_title: "¿Eliminar estas habilidades?",
      confirm_description:
        "Todos los miembros del servidor perderán el acceso a estas habilidades. Puedes recuperarlas con una exportación de la configuración que hayas guardado.\n\n{names}",
      confirm: "Eliminar habilidades",
      cancel: "Cancelar",
      unchanged_title: "Sin cambios",
      unchanged_description: "Conservaste todas las habilidades.",
      success_title: "Habilidades eliminadas",
      success_description:
        "Eliminé las siguientes habilidades del servidor. Para recuperarlas, importa un archivo de configuración que las incluya.\n\n{names}",
    },
    name: "Nombre de la habilidad",
    name_placeholder: "Traductor",
    purpose: "Cuándo usarla",
    purpose_description:
      "Indica cuándo puedo elegirla por mi cuenta. Deja el campo en blanco para usarla solo con /skill.",
    purpose_placeholder: "Cuando alguien pida una traducción al inglés.",
    prompt: "Prompt que se ejecutará",
    prompt_placeholder: "Traduce {input} al inglés. Conserva el tono original.",
    hint: "Escribe `{input}` donde quieras insertar el texto de `/skill`. Por ejemplo, si escribes `bonjour`, `Traduce {input} al inglés.` se convierte en `Traduce bonjour al inglés.`\n\nSi no escribes nada, `{input}` queda vacío. Si el prompt no incluye `{input}`, añado el texto que escribas al final del prompt.",
    server_only_title: "Habilidades del servidor",
    server_only_description: "Usa este comando en un servidor.",
    empty_title: "Aún no hay habilidades",
    empty_description: "Pídele a un administrador del servidor que añada una habilidad.",
    stale_title: "La lista de habilidades cambió",
    stale_description: "Vuelve a ejecutar el comando y elige una opción de la lista actualizada.",
    invalid_title: "Revisa la habilidad",
    invalid_description:
      "Escribe un nombre y un prompt. Usa una sola línea para el nombre y otra para la indicación de uso. Los nombres como `skill:123` están reservados.",
    limit_title: "Se alcanzó el límite de habilidades",
    limit_description:
      "Este servidor admite hasta {limit} habilidades. Elimina una con `/skills remove` antes de añadir otra.",
    duplicate_title: "Ese nombre ya está en uso",
    duplicate_description: "Elige otro nombre o actualiza esta habilidad con `/skills edit`.",
    saved_title: "Habilidad guardada",
    saved_description: "Los miembros ya pueden ejecutar `{name}` con `/skill`.",
    starters: {
      catch_up: {
        name: "Ponme al día",
        prompt:
          "Resume la conversación reciente en unas pocas viñetas breves para poner al día a quien se la perdió. Incluye el tema principal, las decisiones que se hayan tomado y lo que queda pendiente. Limítate a lo que puedes ver en este canal.",
      },
      explain: {
        name: "Explícamelo como si tuviera cinco años",
        prompt:
          "Explica el tema que aparece a continuación. Si está en blanco, explica el tema de la conversación actual. Usa palabras sencillas, una comparación con algo cotidiano y un ejemplo concreto. No des por hecho que quien te lee ya sabe algo del tema.\n\n{input}",
      },
      advocate: {
        name: "Abogado del diablo",
        prompt:
          "Cuestiona el argumento principal del debate. Identifica su supuesto más débil, presenta el contraargumento razonable más sólido y sugiere cómo mejorar la idea original. Mantente en personaje.",
      },
      fact_check: {
        name: "Verificación de datos",
        prompt:
          "Verifica la afirmación que aparece a continuación o, si está en blanco, la afirmación factual más reciente de la conversación. Busca primero en la web si puedes. Di si es precisa, engañosa o falsa, explica por qué en pocas oraciones e indica tu nivel de certeza. Mantente en personaje.\n\n{input}",
      },
    },
  },
};
