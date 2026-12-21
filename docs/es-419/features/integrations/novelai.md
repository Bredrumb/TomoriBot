---
title: "NovelAI"
sidebar:
  order: 4
aiGenerated: true
---

NovelAI conecta modelos de texto (`GLM 4.6`, `Xialong`, `Kayra`, `Erato`) y generación de imágenes de anime. Puedes usar NovelAI para ambos, o combinar su generación de imágenes con otro proveedor de chat.

## Modelos de texto y suscripción
<!-- anchor: text-models-and-subscription -->

| Modelo | Notas |
|---|---|
| `GLM 4.6` | Predeterminado |
| `Xialong` | Requiere Opus. Al seleccionarlo se comprueba tu clave guardada o la clave que agregues después |
| `Erato` | Requiere Opus |
| `Kayra` | |

La suscripción de la clave utilizada determina el espacio de contexto permitido. Los administradores
del servidor pueden comprobar la cuota de generación de Opus con `/novelai usage`.

La [guía de formato de chat](https://docs.novelai.net/en/text/chatformat/) de NovelAI describe el enfoque de estilo historia utilizado para `Kayra` y `Erato`; `GLM 4.6` y `Xialong` utilizan plantillas de chat independientes. El filtrado y el pulido a continuación son las adaptaciones de TomoriBot.

## Preajustes de muestreo
<!-- anchor: sampling-presets -->

Cambiar de modelo de texto, para el servidor o para ti, carga el preajuste de ese modelo y habilita
la temperatura, top-k, top-p y min-p con los valores del preajuste.

| Modelo | Preajuste |
|---|---|
| `Kayra` | `Carefree-Kayra` |
| `Erato` | `Erato-Shosetsu` |
| `Xialong` | `Default-Xialong` |
| `GLM 4.6` | Sus propios valores predeterminados |

Cambia los preajustes o muestreadores en `/config` > `Modelos` > `Muestreadores de texto y parámetros`.
Tus cambios se mantienen hasta que cambies de modelo, aunque reemplaces la clave.

## Contexto y configuración
<!-- anchor: context-and-settings -->

Las configuraciones omitidas se mantienen guardadas en `/config` > `Comportamiento` > `Comportamiento general` para otros proveedores.

| Contenido o configuración | Manejo de NovelAI |
|---|---|
| Atributos de la persona, diálogos de ejemplo, conversación y memorias | Se conservan, incluidas las memorias personales y a corto plazo visibles. Los filtros de privacidad y de etiquetas de memoria siguen aplicándose. |
| Libros de lore | Se conservan como contenido de entradas. El lore siempre activo permanece con la información persistente; el lore activado se sitúa encima de los últimos cuatro turnos de diálogo. |
| Prompts del sistema, de persona y de canal; notas de contexto; reglas del humanizador; condicionamiento; instrucciones de SillyTavern | Omitidos. Xialong utiliza el prompt del sistema de NovelAI. |
| Estado, información de hora/canal/servidor, documentos e inventarios de emojis/stickers/sprites | Omitidos. |
| Avisos de herramientas de memoria | Omitidos, incluidos los avisos generados antes de un ajuste personal o un modelo de respaldo. |
| Metadatos de ATTG y estrellas de calidad | ATTG significa Autor, Título, Etiquetas y Género. Xialong coloca los metadatos primero en su información persistente y utiliza 4 estrellas de forma predeterminada. Erato utiliza las estrellas configuradas; Kayra omite las estrellas. |
| Prellenados de respuesta | Se conservan cuando los controles de prellenado lo permiten. |
| Herramientas y medios | Sin llamadas a herramientas de modelos de texto ni entrada de imágenes/videos. Los comandos de barra y los comandos independientes de generación de imágenes siguen estando disponibles. |
| Límites de tokens | Se cuentan localmente reservando espacio para las respuestas. La longitud de respuesta configurada tiene prioridad sobre la del preajuste y puede reducirse para ajustarse. |

Las etiquetas de interlocutores externos conocidos y las líneas aisladas de `---` o `***` detienen la salida, incluso con la configuración compartida de detención de interlocutor desactivada. Los nombres, alias y etiquetas de sprites de la persona que responde siguen estando permitidos. La protección local preserva el código; las secuencias literales de detención de la API aún pueden coincidir dentro del código generado.

## Recorte de contexto
<!-- anchor: context-trimming -->

Las memorias y el lore comparten hasta el 20% de la ventana de contexto. Las memorias más antiguas se eliminan primero; las entradas sin fecha siguen el orden de su fuente. El lore siempre activo también puede recortarse. Si el prompt aún no cabe, TomoriBot lo recorta en este orden:

| Orden | Contenido eliminado | Contenido protegido |
|---|---|---|
| 1 | Diálogos de ejemplo adicionales | Un intercambio de ejemplo disponible |
| 2 | Memorias y lore | Sin mínimo |
| 3 | Historial de conversación antiguo | Hasta dos intercambios de historial recientes |

Los atributos de la persona, los metadatos de ATTG y el turno actual también permanecen protegidos. La generación falla si el contexto protegido no puede caber. El recorte deja las memorias, el lore y los mensajes guardados sin cambios.

`/tool prompt snapshot` muestra el prompt final, los recuentos de tokens, el límite de respuesta y el informe de recorte.

## Pulido de texto y entrega en Discord
<!-- anchor: text-polishing-and-discord-delivery -->

Los modelos de NovelAI escriben al estilo de su prompt, así que TomoriBot ordena la copia del
historial, las memorias, el lore y los diálogos de ejemplo que les envía. El texto guardado, los demás
proveedores y la gramática no se modifican.

| Se ordena | Se deja igual |
|---|---|
| Los inicios de oraciones y líneas van en mayúscula, y los nombres de personas usan sus mayúsculas y minúsculas configuradas | Código, URL, menciones, formato de Discord, listas, encabezados, citas, tablas y separadores |
| Se agregan los puntos finales que faltan: `*kisses juno*` se convierte en `*Kisses Juno.*` | Líneas que comienzan con código, URL, menciones, emojis o letras no latinas |
| Las memorias pierden las etiquetas de propietario, los ID y los prefijos de etiquetas | Los finales con emojis, kaomojis, código o enlaces no reciben punto |
| Se eliminan las referencias de respuesta, las reacciones y los avisos administrativos. Los gestos se convierten en acciones | Texto literal del usuario que contiene `System:` |
| | Prellenados de respuesta y fragmentos de continuación |

Tu configuración del humanizador sigue controlando las mayúsculas, la puntuación y la división de
mensajes en Discord.

## Generación de imágenes
<!-- anchor: image-generation -->

Elige modelos de NovelAI en `/config` > `Modelos` > `Cambiar modelos de imagen permitidos`, o en
`/personal config` para tu propio proveedor. Genera directamente con `/novelai generate image`, o
pídelo en el chat cuando el modelo de texto admita herramientas.

### Referencias
<!-- anchor: references -->

Indícale a TomoriBot qué partes de una referencia debe usar, por ejemplo: dibuja a Mirri a partir de
su hoja de personaje con el atuendo de la segunda imagen de mi publicación. También puedes solicitar
un avatar.

| Copiar de una referencia | Modelos |
|---|---|
| Personaje o estilo artístico (ambos de una misma imagen cuentan como una referencia) | V4.5, V5 |
| Atuendo | V5 |

- NovelAI [cobra 5 Anlas adicionales por imagen de referencia](https://docs.novelai.net/en/image/precisereference/).
- NovelAI mezcla las referencias de distintas personas en una sola persona, así que TomoriBot usa una
  referencia de personaje para una sola persona por imagen y dibuja al resto a partir de sus
  descripciones.

### Redibujar parte de una imagen
<!-- anchor: redraw-part-of-an-image -->

Nombra el área y describe qué debe reemplazarla, sin imágenes de referencia adicionales. Esto usa un
modelo V4 o V4.5 del servidor y envía la imagen original a Google Gemini para ubicar el área, así que
el servidor necesita credenciales de Google.

### Prompts y texto en imágenes
<!-- anchor: prompts-and-text-in-images -->

El preajuste `Default + Image Generation Expert` escribe etiquetas de estilo imageboard, con
descripciones breves para interacciones o ubicación de texto. En escenas grupales, el escenario
compartido y las indicaciones de cámara se mantienen separados de la apariencia y las acciones de
cada personaje.

Para un diálogo legible, pídele a TomoriBot que incluya el diálogo exacto. Va en una sección final
`Text:`, y los letreros o pantallas se pueden describir en el prompt de la escena.

| Modelo | Idiomas del texto |
|---|---|
| V4, V4.5 | Inglés |
| V5 | Inglés, japonés, chino |

Mantén breve el texto solicitado y evita `no text` entre las etiquetas positivas. La ubicación y la
tipografía, incluida la escritura vertical en japonés, son sugerencias y no garantías.
