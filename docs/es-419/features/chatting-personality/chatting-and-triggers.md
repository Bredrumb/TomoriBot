---
title: "Chat y activadores"
sidebar:
  order: 1
---

TomoriBot responde cuando se le invoca.

## Cómo activarla
<!-- anchor: how-to-trigger-her -->

De forma predeterminada, ella responde cuando tú:

- **Mencionarla**: `@TomoriBot`
- **Responder** con `@ ON` a un mensaje de la cuenta del bot, o responder al mensaje de webhook de una persona
- **Usa una palabra de activación**: cualquier palabra de activación registrada en cualquier parte de un mensaje.
- **Usa `/respond`**: solicita una respuesta manualmente
- **Usa `/skill`** para ejecutar un prompt guardado del servidor

Responder con `@ OFF` solo la mantiene en silencio en los mensajes de la cuenta del bot. Los alters y las publicaciones de sprites se envían mediante un webhook, y Discord no informa el ajuste de `@ ON`/`@ OFF` en los mensajes de webhook, así que cualquier respuesta a ellos activa a esa persona. Comienza la respuesta con `!` para responder sin activar a nadie.

En un DM, envíe un mensaje directamente sin ninguna palabra de activación ni mención.

### Controles de respuesta

Los administradores de servidores pueden habilitar Reintentar y Continuar en `/config` > `Comportamiento` > `Comportamiento de activación` > `Controles de respuesta`. El miembro que originó la respuesta puede usar cualquiera de las dos acciones. Los mensajes nuevos del canal ocultan la fila debajo de la respuesta. Eliminar esos mensajes la vuelve a mostrar si la misma respuesta vuelve a ser la última. Un Reintentar o Continuar aceptado, una respuesta más reciente de una persona o `/refresh` retiran la fila.

- `↻` reintenta toda la respuesta eliminándola y pidiéndole a la misma persona que responda de nuevo. El bot necesita `Gestionar mensajes` para eliminar respuestas enviadas desde su propia cuenta.
- `→` le pide a la misma persona que continúe en un mensaje nuevo.
- `Respaldo utilizado` muestra qué modelo respondió y por qué fallaron los intentos anteriores. Cualquiera que pueda ver la fila puede abrir los detalles y la fila permanece visible. Los miembros con `Administrar servidor` también ven el error completo de cada modelo del servidor que falló, y solo tú ves el error completo de tu proveedor personal. El botón puede aparecer incluso cuando Reintentar y Continuar están desactivados.

### Detener una respuesta

Mientras te responde, envía un mensaje que solo contenga una frase de detención, como `stop`, `wait`, `that's enough` o `もういいよ`. Puedes agregar su nombre o mencionarla, como en `Tomori, stop`. Ella se detiene sin responder y descarta las respuestas pendientes en el canal, igual que con `/kill`. Si estaba creando una imagen, video o clip de voz, publica el mismo aviso de facturación que muestra `/kill`. Solo el miembro al que responde puede detenerla así.

Un mensaje más largo, como `wait, I meant tomorrow`, no la detiene. Lo trata como parte de la conversación y lo tiene en cuenta al responder. Los mensajes retransmitidos mediante Matrix o un bot proxy como PluralKit no pueden detener una respuesta; usa `/kill` en su lugar.

### Administrar palabras de activación
<!-- anchor: managing-trigger-words -->

Los administradores de servidores usan `/config` > `Persona` > `Activaciones` para agregar o eliminar palabras de activación para una persona. La sección `Restricciones de acceso` muestra qué canales y roles pueden activar a la persona seleccionada.
Cambia esos límites en `/config` > `Comportamiento` > [Acceso a la activación](/features/setup-administration/server-moderation/#trigger-access).

Cada palabra de activación pertenece a una sola persona en el servidor. Un alter puede usar una palabra de activación predeterminada como `tomori` cuando ninguna otra persona la use.

Si solo cambias las palabras de activación, la persona sigue recibiendo las actualizaciones del personaje. El servidor conserva tu lista aunque quites todas las palabras o cambien las del preset.

## Habilidades del servidor
<!-- anchor: server-skills -->

Cualquier miembro de un servidor puede usar `/skill`. Elige una habilidad, opcionalmente elige una
persona e ingresa `input` si quieres darle un tema o algún texto a la habilidad. Por ejemplo, prueba
`/skill skill:Opinión polémica input:piña en la pizza` con dos personas diferentes.
La habilidad guía una respuesta pública en el canal actual. Se aplican las mismas reglas de canal,
restricciones de persona, enfriamientos y cuotas que con `/respond`.

De forma predeterminada, todos en el canal ven un aviso cuando alguien ejecuta `/respond` o `/skill`.
En `/config`, abre **Comportamiento** > **Comportamiento de avisos** > **Editar visibilidad de avisos**
y desmarca **Avisos de /respond y /skill** para mostrar el aviso solo a quien ejecutó el comando.
La respuesta de la persona sigue siendo pública. Cuando una persona elige una habilidad por su cuenta,
no hay un aviso de inicio separado.

Los servidores nuevos comienzan con **Ponme al día**, **Explícamelo como si tuviera cinco años**,
**Abogado del diablo** y **Verificación de datos**.
Puedes editar o eliminar cualquiera de ellas.

Con el permiso `Administrar servidor`, abre `/skills manage` para ver los prompts guardados y
administrar hasta 50 habilidades, incluidas las iniciales.

- Elige `+ Añadir habilidad` en el menú y escribe un nombre único y un prompt. Por ejemplo, llámala
  **Traductor** e ingresa `Traduce {input} al inglés. Conserva el tono original.`
  Al ejecutar `/skill skill:Traductor input:bonjour`, se coloca `bonjour` donde escribiste `{input}`.
  Si omites el texto de entrada, el marcador queda vacío. Si el prompt no incluye el marcador,
  el texto de entrada se agrega después del prompt.
- Deja el campo `Cuándo usarla` en blanco para que la habilidad solo se pueda ejecutar con `/skill`.
  Para que la persona pueda elegirla al responder, escribe algo como `Cuando alguien pida una traducción al inglés.`
  Esto requiere un modelo con herramientas habilitadas. El [Modo de herramientas deliberado](/features/capabilities/tools-and-extensions/deliberate-tool-mode/)
  puede restringir aún más cuándo está disponible la herramienta. Cada respuesta puede usar una sola habilidad.
- Si eliges `Eliminar habilidad`, tendrás que confirmar que quieres eliminar la habilidad seleccionada
  para todos los miembros del servidor. Para recuperarla, necesitarás una configuración exportada que la incluya.

El prompt y el texto de entrada pueden tener hasta 2000 caracteres cada uno. Si repites `{input}`,
el prompt completo no debe superar los 4000 caracteres. No incluyas secretos en las habilidades ni
en los textos de entrada. El modelo recibe las instrucciones y puede incluirlas en su respuesta.

## Expresiones y reacciones
<!-- anchor: expressions--reactions -->

Al responder, puede usar emojis, stickers y reacciones emoji personalizados del servidor:

- Los emojis personalizados aparecen de forma natural en las conversaciones con la sintaxis `:name:`.
- Puede enviar una calcomanía por respuesta, como su propio mensaje antes, entre o después de su mensaje de texto.
- Los administradores de servidores pueden agregar [expresiones personalizadas](/es-419/features/chatting-personality/behavior-tweaking/#expressions) con `/expressions manage`: GIF de reacción, chistes con imágenes o enlaces a cualquier sitio web.
- Ejecuta `/expressions initialize` para que sepa cuándo encaja cada emoji y sticker del servidor.

## Canales de roleplay
<!-- anchor: roleplay-channels -->

Los canales de juegos de rol suprimen los mensajes de stickers y emojis personalizados en sus respuestas. Los miembros también pueden usar `/tool delete turn` en canales de juegos de rol para eliminar su último turno sin necesidad del permiso Administrar servidor.

Configura canales de juego de rol en `/config` > `Canales` > Reglas del canal.

## Consciencia situacional

Cada vez que responde, recibe un contexto que describe dónde y cuándo ocurre la conversación:

- **Ubicación**: el nombre del servidor, el nombre del canal o si el chat es un Mensaje Directo.
- **Hora**: hora local del servidor y hora del día desde `/config` > `Comportamiento` > `Comportamiento general`, además de relojes locales para usuarios que configuran una zona horaria en `/personal config`.
- **Participantes**: nombres para mostrar, identificadores de menciones, etiquetas de apariencia y recordatorios pendientes.
- **Actividad Discord**: qué están reproduciendo, transmitiendo, escuchando los participantes actualmente (como pistas de Spotify) o su estado personalizado.

El estado de actividad requiere la intención `Guild Presences` de Discord y respeta la privacidad del usuario (`/personal config`). Los usuarios que aumentan su configuración de privacidad no se incluyen en el contexto de presencia.

## Activación automática (chat sin manos)

La activación automática permite a TomoriBot unirse a conversaciones sin ser mencionado directamente:

- `/config` > `Canales` > `Activación automática` (o `/server autotrigger channels`): elige canales donde responda de forma autónoma.
- `/config` > `Canales` > Activación automática (o `/server autotrigger threshold`): establece cuántos mensajes deben acumularse antes de que ella se una a la conversación.
- `/config` > `Comportamiento` > `Comportamiento de activación`: configura activaciones aleatorias basados en temporizador para un canal.

Usa la activación automática en canales casuales dedicados donde quieras que el bot participe de forma natural.

## Modo de activación deliberada
<!-- anchor: deliberate-trigger-mode -->

Si el nombre de una persona se usa con frecuencia en una conversación normal, las palabras de activación simples pueden activarla por accidente. El modo de activación deliberada (DTM) evita la activación accidental al ignorar las palabras de activación sin adornos.

Cuando DTM está activa:

- `@{trigger}` (la palabra de activación con el prefijo `@`) genera una respuesta
- Discord menciona que `@TomoriBot` aún genera una respuesta
- Las [respuestas que la activan](#how-to-trigger-her) siguen funcionando
- `/respond` todavía funciona
- Las palabras de activación simples sin `@` ya no la desencadenan.

### Control del servidor y personal

- `/server dtm`: los administradores del servidor alternan el valor predeterminado del servidor.
- `/personal config`: los miembros individuales anulan la configuración de sus propios mensajes:
  - `off`: permitir siempre palabras de activación simples
  - `follow`: sigue la configuración del servidor
  - `on`: siempre requiere invocación deliberada

En `/help`, elige `Comportamiento` y luego `Modo de Activación Deliberada` para obtener el resumen de Discord.

:::note
El modo de activación deliberada (esta página) controla cuándo responde. El modo de herramienta deliberada controla qué herramientas se presentan al modelo en un turno. Ambos se abrevian "DTM" en Discord; consulte [Herramientas y extensiones](/features/capabilities/tools-and-extensions/deliberate-tool-mode/).
:::
