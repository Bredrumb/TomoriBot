---
title: "Múltiples personas"
# Keyword-rich <title> targeting "AI companion Discord" queries; replaces
# Starlight's default "{title} | TomoriBot" for this page only. H1 and sidebar
# keep the plain title. The homepage title bets on "AI agent" + "roleplay" -
# this page carries the "companion" keyword instead.
head:
  - tag: title
    content: "TomoriBot | AI Companions & Personas for Your Discord Server"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "Usa varios compañeros de IA en un mismo servidor de Discord. Cada persona puede tener su propio avatar, palabras de activación y forma de hablar."
sidebar:
  order: 2
---

La personalidad de TomoriBot se guarda en una persona: su nombre, avatar, rasgos, forma de hablar y comportamiento. Puedes usar varias personas a la vez, cada una como un personaje distinto con sus propias palabras de activación y avatar de webhook. Esta página explica cómo se comportan las personas. Para hechos y recuerdos, consulta [Memoria](/es-419/features/knowledge/memory/long-term-memory/).

## Crear una persona

- `/persona create`: crea una persona personalizada desde cero.
- `/persona generate`: haz que la IA genere una persona a partir de un prompt y una imagen (requiere un proveedor que admita salida estructurada). También puedes proporcionar un preajuste de TomoriBot o una tarjeta de SillyTavern existente (consulta [Soporte SillyTavern](/es-419/features/integrations/sillytavern-support/)).
- `/persona default`: cambia a uno de los caracteres predeterminados integrados.
- `/persona export` y `/persona import`: realice copias de seguridad o comparta archivos personales. La importación admite la adición de un personaje como personaje alternativo con sus propios activadores y avatar de webhook.
- `/persona replace`: permite que un administrador del servidor cambie un personaje y conserve sus memorias, su rol de persona principal o alter y las asignaciones de canal. Elige un personaje integrado o sube una tarjeta de personaje apta para todo público en PNG o JSON. Exporta primero el personaje anterior si quieres conservar sus ajustes y sprites. Una tarjeta JSON conserva el avatar actual.
- `/persona remove`: eliminar una alter persona.

Al reemplazar un personaje, el lorebook permanece igual, a menos que elijas **Importar** o **Borrar**. Importar carga las entradas de la tarjeta. Una lista vacía borra el lorebook. Revisa con atención la confirmación, ya que las personas con el mismo linaje de memoria comparten el lorebook dentro del servidor.

### Trasladar una persona a otro servidor

Para que una persona personalizada conserve la identidad que la vincula con sus memorias,
ejecuta `/persona export` en el servidor de origen e importa el nuevo archivo de TomoriBot
con el mismo bot. Elige conservar las memorias al importar. Si usas una tarjeta antigua que
no permite verificar esa identidad, la persona empieza de cero en los servidores donde
nunca se haya usado.

El archivo no contiene memorias personales. Cualquiera que lo reciba puede recuperar la misma
persona. Esta conserva sus memorias personales sobre quienes hablan con ella en cualquiera de
los dos servidores. Las memorias del servidor se quedan en el servidor de origen.

## Personas alter

Por defecto, un servidor admite hasta 50 personas, incluida la persona principal y hasta 49 alters.
Quien aloja el bot puede cambiar este límite con `MAX_PERSONAS_PER_SERVER`. Si llegas al límite,
aún puedes reemplazar a la persona principal. Para agregar otro alter, elimina uno primero
con `/persona remove`.

Las personas alter permiten que varios personajes convivan en un servidor:

- Cada alter tiene su propia personalidad, palabras de activación y avatar de webhook, por lo que cada personaje publica con su nombre e imagen en el mismo canal.
- Un alter nuevo necesita al menos una palabra de activación que ninguna otra persona use. Si todas sus palabras de activación están ocupadas, el bot se niega a agregarlo y nombra a la persona que ya usa cada una. Agrega una palabra nueva con la opción `triggers` de `/persona default` o `/persona import`.
- Varios alters pueden responder a un mismo mensaje, hasta el límite configurado en `/config` > `Comportamiento` > `Comportamiento de activación`.
- Responder directamente a un mensaje de webhook continúa la conversación con esa persona.
- Agrega alters con `/persona import`, seleccionando la opción de alter, y adminístralos con `/persona` y `/persona remove`.

Para conocer cómo se dirigen las respuestas y se identifica cada webhook, consulta la [arquitectura de múltiples personas](/en/architecture/subsystems/multi-persona/).

### Elegir quién habla en una escena

En `/generate scene`, elige dos personas distintas con `persona_1` y `persona_2`. Usa
`persona_3` para agregar una tercera. Escribe un nombre para buscar entre las personas
que puedes usar en ese canal. En el formulario, indica el número de rondas y agrega
las instrucciones que quieras. En cada ronda, las personas hablan en el orden que elegiste.

## Dar forma a la personalidad

Afina cómo se ve, habla y se comporta una persona desde `/config`. En servidores, esto requiere `Administrar servidor`, incluido ver o editar atributos y diálogos de ejemplo. Los propietarios de mensajes directos pueden configurar su propia persona.

### Atributos
<!-- anchor: attributes -->

Abre `/config` > `Persona` > `Identidad y personalidad` para definir rasgos de personalidad o detalles físicos (como `friendly`, `red hair` o `ends sentences with *Nya~*`).

:::tip
Cuando agregues o edites un atributo, marca `Atributo público` en `Visibilidad` para que otras personas
puedan ver ese detalle cuando compartan una conversación. Mantén los secretos en privado y marca los detalles
que otros personajes notarían, como la apariencia o los gestos, como públicos.
:::

### Diálogos de ejemplo
<!-- anchor: sample-dialogues -->

Abre `/config` > `Persona` > `Identidad y personalidad` para enseñarle su estilo de hablar con el ejemplo.
Usa macros de nombres para referirte a la persona que activó la respuesta o a la persona activa.
Consulta [Macros de prompt](/features/prompt-macros/#names).

```text
{user}: What's your favorite hobby?
{bot}: Fufu~ I like knitting tiny clothes for tiny plushies~♥
```

Consejos para ejemplos de diálogos eficaces:

- Escribe intercambios naturales que muestren en lugar de contar.
- Muestra el tono y el vocabulario que quieres que use.
- Agrega variedad en varios ejemplos para que pueda generalizar bien.

### Nombre y avatar

Abre `/config` > `Persona` > `Identidad y personalidad` para configurar cómo se llama y cargar su foto de perfil.

Para una persona integrada personalizada, los administradores del servidor pueden elegir `Resincronizar con preajuste` en esta página. La confirmación muestra qué prompt, atributos, diálogos de muestra, avatar y sprites cambiarán. La resincronización sigue las futuras actualizaciones del preajuste y descarta esas ediciones locales. Mantiene el nombre de la persona, las palabras de activación, los hábitos de nombramiento, las memorias, el historial y otros ajustes. Una persona que ya sigue su preajuste muestra `Sincronizada con preajuste`; las personas personalizadas no tienen botón de resincronización.

También puedes configurar un prompt de sistema personalizado en `/config` > `Comportamiento` > `Comportamiento general`; consulta [Ajustes de comportamiento](/es-419/features/chatting-personality/behavior-tweaking/).

### Hábitos de nomenclatura

Los administradores de servidores pueden abrir `/config` > `Persona` > `Hábitos de nombramiento` para establecer cómo una persona se dirige a los miembros:

- Configura prefijos, sufijos y términos de dirección masculinos, femeninos y neutros separados.
- Diferentes personas pueden dirigirse al mismo usuario con diferentes títulos (como uno que lo llama "Capitán" y otro que lo llama "Senpai").
- Los ajustes personales siguen a cada usuario a través de los servidores; consulta [Personalización](/es-419/features/knowledge/personalization/).

## Sprites (avatares de emoción)
<!-- anchor: sprites-emotion-avatars -->

Los sprites son avatares alternativos a los que cambia una persona durante una conversación para reflejar emociones (como `happy`, `mad` o `embarrassed`).

Al responder, elige el objeto que coincide con su emoción. Para usar uno, comienza la línea de respuesta con `PersonaName (label):` y Discord entrega ese mensaje con el avatar del sprite correspondiente. Si ningún objeto encaja, ella responde con su avatar predeterminado.

Administrar sprites en `/config` > `Persona` > Sprites (requiere Administrar servidor):

- **Agregar o reemplazar**: selecciona la persona, proporciona una etiqueta, carga una imagen (PNG, JPG o GIF) y, opcionalmente, escribe instrucciones de uso que describan cuándo mostrarla.
- **Editar**: actualiza la etiqueta, imagen o instrucciones de un objeto existente.
- **Eliminar**: elimina los sprites que ya no deseas.
- **Exportar e importar**: comparte o haz una copia de seguridad del paquete completo de sprites de la persona como un archivo.

La palanca `Guardar como identidad` muestra el autor del mensaje como `Label (Persona)` en Discord, útil para caracteres con múltiples formas.

Reemplazar el avatar de una persona predeterminada borra sus sprites incorporados, porque representan el personaje original. Los sprites que agregaste tú mismo permanecen intactos. La ejecución de `/persona default` restaura los sprites integrados.

## Elección de persona por canal

Para elegir qué persona te responde en un canal específico sin cambiar la configuración de todo el servidor, usa el enfoque personal; consulta [Personalización](/es-419/features/knowledge/personalization/#personal-spotlight).
