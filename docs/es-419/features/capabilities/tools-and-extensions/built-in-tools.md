---
title: "Herramientas integradas"
sidebar:
  order: 0
---

Las herramientas dependen de que el proveedor activo y el modelo admitan llamadas a herramientas. Muchas están protegidas detrás de un indicador de función (`/config` > Plugins > Herramientas disponibles), un permiso de Discord, una capacidad del modelo o una clave de API opcional.

:::tip
Si una capacidad no parece estar disponible, pregúntale por qué. Puede informar los indicadores de función del servidor y si el modelo activo admite llamadas a herramientas, lo que generalmente indica la configuración que se debe ajustar.
:::

| Herramienta | Macro de prompt | Requiere | Qué hace |
|---|---|---|---|
| Revisar capacidades | `{capabilities_tool}` | - | Comprueba las capacidades actuales del chat, comandos o configuraciones antes de responder. |
| Crear / actualizar memoria a largo plazo | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | Guarda o reemplaza un hecho estable del servidor o una preferencia de usuario. |
| Actualizar memoria a corto plazo | `{short_term_memory_tool}` | - | Guarda memoria de trabajo temporal para el canal actual o el arco de la historia. |
| Crear / actualizar tarea | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | Programa o edita recordatorios y tareas automáticas (consulta [Tareas programadas](/features/capabilities/scheduled-tasks/)). |
| Mensaje multicanal | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + el solicitante puede publicar allí | Actúa en otro canal o hilo, con informe opcional. |
| Crear hilo | `{create_thread_tool}` | `thread_creation_enabled` + permisos de hilo (también los del solicitante, para otro canal) | Abre un hilo público y publica su mensaje inicial. |
| Lanzar dados | - | `dice_rolling_enabled` | Lanza dados públicamente y usa el resultado obtenido en el juego de rol. |
| Seleccionar sticker | `{sticker_tool}` | `sticker_usage_enabled` | Agrega un sticker coincidente del servidor o una expresión personalizada a una respuesta. |
| Administrar mensaje | `{manage_message_tool}` | `manage_message_enabled` | Fija, edita o elimina mensajes recientes (fijar necesita `Administrar mensajes`). |
| Bloquear / desbloquear usuario | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | Silencio/bloqueo de un usuario en el ámbito de la persona (no toca las memorias). |
| Interactuar con mensaje reciente | `{message_interaction_tool}` | - | Reacciona o envía una respuesta breve a un mensaje reciente. |
| Ver foto de perfil | `{profile_picture_tool}` | modelo de visión o `vision_llm` | Inspecciona el avatar de un usuario o de la persona. |
| Leer documento | `{document_tool}` | - | Extrae texto de un PDF o cualquier archivo de texto UTF-8: código fuente (`.py`/`.ts`/`.rs`/…), `.json`, `.yaml`, `.md`, `.txt` y cualquier adjunto no binario. |
| Revelar metadatos del mensaje | `{message_metadata_tool}` | - | Anota turnos recientes con identificadores y marcas de tiempo para una selección precisa. |
| Procesar video de YouTube | `{youtube_tool}` | modelo con soporte de video | Analiza un enlace específico de YouTube bajo demanda. |
| Visor de movimiento | `{motion_viewer_tool}` | `motion_viewer_enabled` + soporte de imágenes en el modelo de chat o un modelo de visión independiente | Inspecciona un GIF animado o muestrea un video adjunto en imágenes con marcas de tiempo. |
| Analizar imagen | `{image_analysis_tool}` | `vision_llm` configurado | Delega la comprensión de imágenes a un modelo de visión independiente. |
| Generar imagen / imagen de anime | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + proveedor compatible | Genera o edita imágenes (consulta [Generación de medios](/features/capabilities/media-generation/image-generation/)). |
| Búsqueda de etiquetas Danbooru | `{tag_search_tool}` | `danbooru_enabled` | Convierte nombres de personajes, apodos y conjeturas de etiquetas en etiquetas exactas de Danbooru (consulta [Búsqueda de etiquetas Danbooru](/features/capabilities/tools-and-extensions/danbooru/)). |
| Búsqueda de arte Danbooru | `{booru_post_search_tool}` | `danbooru_enabled` | Publica hasta 4 imágenes existentes de Danbooru para 1 o 2 etiquetas (consulta [Búsqueda de arte y lectura de publicaciones](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)). |
| Lectura de publicaciones Danbooru | - | `danbooru_enabled` | Lee las etiquetas agrupadas de una publicación de Danbooru a partir de su ID o enlace. |
| Generar mensaje de voz | `{voice_message_tool}` | modelo de voz + voz de persona + `voice_message_enabled` | Envía una respuesta de voz hablada en Discord. |

### Visor de movimiento
<!-- anchor: motion-viewer -->

Adjunta un GIF o video y pregúntale a Tomori sobre el movimiento. Los modelos con soporte de video nativo siguen usando la entrada de video habitual. De lo contrario, el Visor de movimiento genera hojas de contacto a partir de muestras del video. Cada mosaico incluye una marca de tiempo. Las muestras no incluyen audio y pueden pasar por alto acciones breves entre fotogramas.

Si tu modelo de chat acepta imágenes, recibe las muestras directamente. Si solo acepta texto, elige un modelo de visión en `/config` > `Modelos` > `Cambiar modelos`. Tomori envía las muestras y sus marcas de tiempo al modelo en una sola solicitud, y entrega la descripción al modelo de chat. Esta solicitud adicional puede generar un cargo de tu proveedor de visión. El Visor de movimiento no está disponible sin entrada de imágenes ni un modelo de visión.

Con el permiso `Administrar servidor`, abre `/config` > `Plugins` > `Visor de movimiento` para ajustar la configuración de muestreo. Activa o desactiva la herramienta en `/config` > `Plugins` > `Herramientas disponibles`.

| Ajuste | Predeterminado | Efecto |
|---|---|---|
| Tamaño máximo del archivo | Valor predeterminado del host (normalmente 25 MB) | Tamaño máximo del GIF o video que abrirá el visor. Déjalo en blanco para seguir el valor predeterminado del host o ingresa un tamaño dentro del límite máximo que se muestra. |
| Salida del GIF | Fotogramas individuales | Envía hasta 10 imágenes fijas con sus tiempos de inicio y fin. Elige la cuadrícula para usar el mismo presupuesto de imágenes que los videos. |
| Resolución de la cuadrícula | 1280 px | Longitud máxima del lado más largo de toda la hoja de contacto. |
| Fotogramas por cuadrícula | 9 | Máximo de mosaicos por hoja. Menos mosaicos dejan más espacio para cada imagen. |
| Cuadrículas por archivo | 2 | Limita la cantidad de hojas que se envían al modelo por archivo adjunto. |

El presupuesto predeterminado admite hasta 18 fotogramas de video. A 6 Mbps, 25 MB contienen unos 35 segundos, con una muestra cada 1,9 segundos. Una grabación con la misma resolución puede tener otra tasa de bits y duración. Si un clip supera el límite, sube un fragmento más corto o una copia más pequeña. Las dimensiones de fotograma muy grandes o una decodificación lenta también pueden impedir el procesamiento.

### Bloques de prompt condicionales
<!-- anchor: conditional-prompt-blocks -->

Usa [macros de herramientas](/features/prompt-macros/#tool-macros) para insertar nombres de funciones en
las instrucciones guardadas. Usa [bloques condicionales](/features/prompt-macros/#conditional-prompt-blocks)
para incluir esas instrucciones solo cuando una herramienta o capacidad esté disponible.
