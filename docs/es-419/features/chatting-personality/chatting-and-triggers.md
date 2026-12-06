---
title: "Chat y activadores"
sidebar:
  order: 1
---

TomoriBot responde cuando se le invoca. Esta página cubre las formas en que se puede activar, cómo habilitar el chat con manos libres con activación automática y cómo evitar activaciones accidentales con el modo de activación deliberada.

## Cómo activarla
<!-- anchor: how-to-trigger-her -->

De forma predeterminada, ella responde cuando tú:

- **Mencionarla**: `@TomoriBot`
- **Responder** con `@ ON` a un mensaje de la cuenta del bot, o responder al mensaje de webhook de una persona
- **Utilice una palabra de activación**: cualquier palabra de activación registrada en cualquier parte de un mensaje.
- **Utilice `/respond`**: solicite una respuesta manualmente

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

Los administradores de servidores usan `/config` > `Persona` > Activadores para agregar o eliminar palabras de activación para la persona activa. Los miembros sin Administrar servidor pueden ver los activadores existentes en modo de solo lectura.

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

- `/config` > `Canales` > Auto-Trigger (o `/server autotrigger channels`): elige canales donde responda de forma autónoma.
- `/config` > `Canales` > Activación automática (o `/server autotrigger threshold`): establece cuántos mensajes deben acumularse antes de que ella se una a la conversación.
- `/config` > `Comportamiento` > Comportamiento del disparador: configura disparadores aleatorios basados en temporizador para un canal.

Utilice la activación automática en canales casuales dedicados donde desee que el bot participe de forma natural.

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

En `/help`, elija `Comportamiento` y luego `Modo de Activación Deliberada` para obtener el resumen de Discord.

:::note
El modo de activación deliberada (esta página) controla cuándo responde. El modo de herramienta deliberada controla qué herramientas se presentan al modelo en un turno. Ambos se abrevian "DTM" en Discord; consulte [Herramientas y extensiones](/features/capabilities/tools-and-extensions/deliberate-tool-mode/).
:::
