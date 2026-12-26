---
title: "Ajuste del comportamiento"
sidebar:
  order: 3
---

Puedes ajustar lo que TomoriBot puede hacer y cómo genera respuestas en `/config`, incluida la página de permisos. Para la personalidad, consulta [Múltiples personas](/es-419/features/chatting-personality/multiple-personas/); para el conocimiento, consulta [Memoria](/es-419/features/knowledge/memory/long-term-memory/).

Si tienes el permiso `Administrar servidor`, ejecuta `/overrides` para ver qué canales y personas
tienen ajustes propios. Abre `Modelos` y desmarca las excepciones que quieras eliminar. En
`Prompts`, `Notas` o `Comportamiento`, elige `Ver` para consultar el valor guardado y saber
dónde editarlo en `/config`. Al eliminar un prompt o una nota se borra el texto guardado.
Copia lo que quieras conservar antes de confirmar.

## Capacidades: lo que puede hacer
<!-- anchor: capabilities-what-shes-allowed-to-do -->

`/config` > `Plugins` controla las herramientas, las adiciones de contexto y la revisión de respuestas opcional:

- **`Herramientas disponibles`**: generación de imágenes, `Uso de Stickers`, creación de hilos, administración de mensajes, bloqueo de usuarios, autoaprendizaje, mensajes de voz y más. Cada palanca activa la herramienta correspondiente (consulte [Herramientas y extensiones](/features/capabilities/tools-and-extensions/built-in-tools/)), por lo que desactivar el `Uso de Herramientas` las desactiva todas a la vez.
- **`Adiciones de contexto`**: personalización, emojis en las respuestas y reconocimiento del tiempo. Estos agregan información a su mensaje, por lo que continúan funcionando cuando el `Uso de Herramientas` está desactivado.

El resumen automático de memoria a corto plazo se activa en `/config` > `Comportamiento` > `Memoria avanzada`. Cuando una capacidad está desactivada, no puede realizar esa acción independientemente de las solicitudes del usuario.

## Revisión de respuestas
<!-- anchor: response-drafting -->

Activa `Revisión de respuestas` durante `/setup` o en `/config` > `Plugins`. Por defecto está
desactivada. Los administradores del servidor la configuran para todas las personas. También se
aplica a las respuestas en cola y a las escenas generadas. Tus mensajes directos tienen sus
propios ajustes. Antes de que Tomori envíe una respuesta, un revisor comprueba si el borrador
respeta la voz del personaje y encaja en la escena. Cada revisión toma más tiempo y consume más
tokens. El revisor puede pedir una sola vez que se reescriba la respuesta y luego revisa la
nueva versión.

En `/config`, elige el modelo revisor, las instrucciones y lo que verá el revisor. En
`Comprobaciones de reglas`, el verificador integrado busca repeticiones de forma local. Si
activas `Conversación reciente`, puede comparar el borrador con las respuestas recientes de la
misma persona. El informe puede aumentar el consumo de tokens de la revisión. Solo el revisor
decide si un patrón perjudica la respuesta. Elige `Ninguno` para omitir las comprobaciones
durante la revisión o selecciona un verificador de estilo de tu espacio de trabajo para
enviarle los borradores.

## Expresiones
<!-- anchor: expressions -->

Las expresiones permiten que tus personas reaccionen con más que palabras. Puede usar los emojis y stickers de tu servidor, y puedes darle reacciones propias: un GIF favorito, una imagen de una broma interna o un enlace a cualquier cosa en la web. Describe cuándo encaja cada una y la enviará cuando llegue el momento.

Los miembros con `Administrar servidor` abren `/expressions manage` para explorar todo en tres pestañas: `Emojis`, `Stickers` y `Personalizadas`.

No usa emojis, stickers ni expresiones personalizadas del servidor en canales de juego de rol. Para permitirlos en un canal, quítalo de Canales de juego de rol en `/config` > `Canales` > Reglas del canal.

### Emojis y stickers de tu servidor

Ejecuta `/expressions initialize` y observará cada emoji y sticker para aprender cuándo encaja. Los que se añadan después se mostrarán como no inicializados en `/expressions manage` hasta que lo vuelvas a ejecutar. Para corregirla, selecciona uno y elige `Editar` para cambiar su descripción y emoción, o `Borrar información` para eliminarlos.

### Expresiones personalizadas

En `Personalizadas`, abre el menú y elige `+ Agregar una expresión personalizada`. Ponle un nombre, una descripción de cuándo usarla, una emoción y un enlace o un archivo. Lee la descripción para decidir cuándo enviarla, así que sé específico: "cuando el chat se descontrole" funciona mejor que "divertido".

Un enlace puede apuntar a cualquier cosa. Lo publica exactamente como se guardó, y Discord lo muestra como cualquier enlace: un enlace GIF de un sitio como Tenor se reproduce como GIF, un enlace de imagen muestra la imagen y un sitio web muestra su tarjeta de vista previa. Eso hace que los enlaces sean buenos para bromas, como el sitio web de un hospital para cuando el chat se descontrole. Los enlaces deben comenzar con `https://`.

Los archivos pueden ser PNG, JPEG, WebP, GIF o MP4, de hasta 10 MB.

Un servidor puede guardar 20 archivos y 40 enlaces por defecto. Un enlace de archivo adjunto de
Discord cuenta como archivo, porque guarda una copia antes de que el enlace de Discord expire.

Cada persona puede usar una nueva expresión personalizada. Para guardarla para personas específicas, selecciónala y usa `Agregar persona`. Eliminar a la última persona de esa lista la abre a todos de nuevo.

### Cómo las usa

Con `Uso de stickers` activado en `/config` > `Plugins`, envía como máximo una expresión por respuesta, como su propio mensaje antes, entre o después de su texto. No las usa en [canales de rol](#roleplay-channels).
`/expressions manage` muestra cuántas veces las personas han usado cada una.

## Canales de roleplay
<!-- anchor: roleplay-channels -->

Los canales de juegos de rol suprimen los mensajes de stickers y emojis personalizados en sus respuestas. Los miembros también pueden usar `/tool delete turn` en canales de juegos de rol para eliminar su último turno sin necesidad del permiso Administrar servidor.

Configura canales de juego de rol en `/config` > `Canales` > Reglas del canal.

## Ajuste de generación
<!-- anchor: generation-tuning -->

- `/config` > `Modelos` > `Muestreadores de texto y parámetros`: parámetros de muestreo como temperatura y top-p. Una temperatura más alta produce más variedad.
- `/config` > `Comportamiento` > `Comportamiento general`: humanizador de respuesta. Mensajes con ritmo agrega retrasos y pausas entre mensajes transmitidos. El ritmo y ambas opciones de división requieren transmisión en vivo; forzar minúsculas también funciona sin transmisión. Estos ajustes se aplican a todo el servidor de forma predeterminada o a una persona individual. `/setup` ofrece los mismos hábitos en cuatro preajustes listos para usar.
- `/config` > `Comportamiento` > `Comportamiento general`: límite del historial de mensajes. Súbelo para un contexto conversacional más profundo o bájalo para ahorrar tokens. Esto es un máximo: el historial reciente crece y luego descarta mensajes más antiguos en lotes. Consulta [Dentro del prompt](/features/knowledge/inside-the-prompt/) para conocer las reglas de ventana y ubicación.

## Prompt del sistema
<!-- anchor: system-prompt -->

El mensaje del sistema se encuentra encima de la persona y da forma al `Comportamiento general`:

- `/config` > `Comportamiento` > `Comportamiento general`: establece una instrucción personalizada del sistema (hasta 16.000 caracteres).
- `/config` > `Comportamiento` > `Comportamiento general`: elige entre los preajustes de instrucción del sistema. `Default + Image Generation Expert` agrega pautas para etiquetas de anime y atuendos de personajes precisos a la instrucción predeterminada (consulta [Búsqueda de etiquetas](/features/capabilities/media-generation/image-generation/#tag-lookup)).
- `/config` > `Comportamiento` > `Comportamiento general`: restablecer los valores predeterminados. La confirmación muestra el mensaje anterior para que pueda restaurarlo si se borra accidentalmente.
- `/config` > `Comportamiento` > `Comportamiento general`: agrega una `Nota de contexto`, una instrucción del sistema ubicada cerca del último mensaje, a la profundidad que elijas. Úsala para recordarle al modelo lo que suele olvidar en chats largos.

Usa [macros de prompt](/features/prompt-macros/) para insertar nombres o
herramientas disponibles en el prompt del sistema o en el prellenado de respuesta.

Cuando un [preajuste de SillyTavern](/features/integrations/sillytavern-support/) está activo, este controla el prompt del sistema. Desactiva el preajuste para editar el prompt guardado del servidor de nuevo.

## Salida sin censura
<!-- anchor: uncensored-output -->

TomoriBot no tiene filtro de contenido propio: no agrega ninguna capa de moderación encima del modelo y responde con lo que genera el proveedor. `/nsfw jailbreaks` no habilita funciones de bot ocultas; evita filtros del lado del proveedor que son más estrictos de lo deseado.

Alterna tres técnicas independientes (todas desactivadas de forma predeterminada):

- **Inyección rápida**: agrega un bloque de instrucciones al contexto para alejar el modelo de rechazos innecesarios.
- **Espacios Unicode**: intercambia espacios normales por espacios Unicode similares para que los filtros de palabras clave no se activen en frases, aplicadas tanto al mensaje como a su respuesta.
- **Sanitize**: oculta palabras sensibles por el mismo motivo, tanto en solicitudes como en respuestas.

Ninguno de estos cambia lo que el modelo puede hacer; solo reducen la frecuencia con la que un filtro de proveedor bloquea una salida que de otro modo sería normal. Algunas de estas opciones tienen restricción de edad; consulte [Comandos restringidos por edad](/es-419/features/setup-administration/age-restricted-commands/).

## Apariencia y hora

- `/config` > `Persona` > `Identidad y personalidad`: cómo se autodenomina.
- `/config` > `Comportamiento` > `Comportamiento general`: la zona horaria del servidor, utilizada para respuestas con reconocimiento de tiempo y tareas programadas.

---

¿Busca controles administrativos y de costos (cuotas, listas blancas, BYOK) en lugar de comportamiento? Aquellos que viven bajo [Moderación del servidor](/es-419/features/setup-administration/server-moderation/).
