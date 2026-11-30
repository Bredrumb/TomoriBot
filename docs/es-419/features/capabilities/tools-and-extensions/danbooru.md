---
title: "Búsqueda en Danbooru"
sidebar:
  order: 6
---

La búsqueda de etiquetas de Danbooru ayuda a TomoriBot a descubrir cómo luce un personaje antes de generar una imagen. También puede encontrar etiquetas de atuendo y cosplay cuando le pides vestir a otro personaje como él. Los modelos de imágenes de anime como NovelAI usan estas etiquetas para describir al personaje y su ropa.

Con `Búsqueda en Danbooru` activada (`/config` > `Plugins` > `Herramientas disponibles`, activada de forma predeterminada), ella puede buscar etiquetas antes de usar su herramienta de generación de imágenes:

- Los nombres, apodos y errores tipográficos se resuelven a la etiqueta real (`ryza` pasa a ser `reisalin stout`), indicando cuántas publicaciones la usan. Una coincidencia corregida o parcial puede ser algo distinto, por lo que ella lo comprueba.
- Para un personaje o uno de sus atuendos, también obtiene las etiquetas que aparecen con más frecuencia junto a él, sus atuendos nombrados, la etiqueta de cosplay y un breve resumen de wiki. Estas etiquetas provienen exclusivamente de publicaciones generales y sensibles, en todos los canales.

Cada búsqueda publica una tarjeta de **Búsqueda de etiquetas de Danbooru** con lo encontrado, incluyendo las etiquetas del personaje en un bloque que puedes copiar y pegar en un prompt manual de `/generate image`. La tarjeta permanece visible en cualquier nivel de detalle de avisos, y las respuestas posteriores pueden reutilizar sus etiquetas sin volver a buscar. Puedes ocultarla en `/config` > Comportamiento > Avisos como cualquier otro aviso. Cuando la persona busca etiquetas por su cuenta, como durante un Natural Nudge o un recordatorio, la tarjeta va solo al registro de pensamiento (si tu servidor tiene uno), por lo que una respuesta posterior vuelve a buscar cuando necesita esas etiquetas.

### Búsqueda de arte y lectura de publicaciones
<!-- anchor: art-search-and-post-reading -->

El mismo interruptor le permite compartir arte existente y leer las etiquetas de una publicación:

- Si le pides que muestre arte de algo, publica hasta 4 imágenes aleatorias bien valoradas de Danbooru en un solo mensaje, con un enlace a cada publicación. Las imágenes cuestionables y explícitas se ocultan tras un spoiler. Danbooru solo permite 2 etiquetas por búsqueda, así que ella elige las más específicas, habitualmente el personaje o la serie.
- Si le das un ID de publicación de Danbooru o un enlace `danbooru.donmai.us/posts/`, lee sus etiquetas agrupadas en personaje, serie, artista, meta y general.

En el modo de herramientas deliberado, un enlace de publicación en el mensaje le ofrece el lector de publicaciones, y pedir ver arte "de" algo (o nombrar Danbooru) le ofrece la búsqueda de arte y la búsqueda de etiquetas. Una solicitud de generación de imágenes también le ofrece la búsqueda de etiquetas, para que pueda revisar primero las etiquetas de un personaje.

Cualquiera puede ejecutar también `/booru search` para obtener la misma galería sin pedírselo a ella. Sugiere etiquetas a medida que escribes, convierte un apodo o error tipográfico en la etiqueta real, y el pie de página muestra lo que se buscó. El parámetro opcional `count` define cuántas imágenes enviar, de 1 a 10 (por defecto: 4). Si coinciden menos publicaciones, envía los resultados disponibles.
El interruptor controla sus herramientas. Para restringir quién puede usar `/booru search`, usa `Ajustes del servidor` > `Integraciones` en Discord.

Las clasificaciones siguen las reglas del canal. Las publicaciones generales y sensibles funcionan en cualquier lugar; las cuestionables y explícitas solo en canales para mayores de edad. Un hilo sigue a su canal principal, y los mensajes directos cuentan como no restringidos por edad. Una publicación con clasificación superior a general que esté etiquetada como `loli`, `shota` o `toddlercon` nunca se publica ni se lee, en ningún canal.
