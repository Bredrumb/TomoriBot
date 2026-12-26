---
title: "Generación de imágenes"
sidebar:
  order: 1
---

TomoriBot puede generar imágenes a partir de una descripción o editando una imagen de referencia. Pregúntale en el chat o usa `/generate image`. Para la generación manual con [NovelAI](/features/integrations/novelai/#image-generation), usa `/novelai generate image`.

:::tip
Si TomoriBot no genera la imagen que le pides en el chat, prueba `Escribir mi propia idea` en
`/generate image`. Esta opción llama directamente al modelo de imagen, incluso si el modelo
de chat no puede usar herramientas.
:::

Con `Dibujar lo que está pasando ahora`, usa `persona` para elegir quién planifica y publica
la imagen. Si dejas el campo en blanco, la publica la persona principal. Si no puedes usarla
en este canal, TomoriBot elige la primera persona disponible. La opción `Escribir mi propia idea`
ignora `persona`.

## Qué puede hacer

- **Texto a imagen**: genera una imagen a partir de una descripción.
- **Imagen a imagen**: edita o cambia el estilo de una imagen existente.
- **Inpainting**: vuelve a dibujar una región específica manteniendo el resto.
- **Pintura exterior**: extiende el lienzo más allá del marco original.
- **Relaciones de aspecto personalizables**.
- **Imágenes de referencia**: extraídas de archivos adjuntos de mensajes, stickers, emojis o avatares de usuarios y personas. Menciona a un usuario o persona para usar su avatar como referencia.

El parámetro opcional `model` elige un modelo para esta imagen sin cambiar tus valores predeterminados.
El autocompletado incluye modelos compatibles de los proveedores guardados de tu servidor y de tus proveedores personales;
las entradas personales muestran `(vía proveedor personal)`. Déjalo en blanco para usar el modelo habitual. En el modo Auto,
esto selecciona el modelo de imagen mientras que el modelo que planifica el prompt se mantiene igual.

Establece `nsfw` en `true` para ocultar la imagen generada detrás de un spoiler de Discord, en cualquiera de los modos. Esto solo
cambia la forma en que Discord muestra la imagen; no cambia la generación ni los filtros de contenido del proveedor.

Los modos de edición disponibles dependen del backend activo. Trabajo de texto a imagen e imagen a imagen en proveedores de nube (Google, Vertex, OpenRouter). La pintura interna y externa son compatibles con los puntos de conexión personalizados locales [ComfyUI](/es-419/self-hosting/local-endpoints/setup-comfyui/) y dependen de las capacidades declaradas de ese punto de conexión. Los modos que su configuración no admite se ocultan automáticamente del modelo.

Cuando genera una imagen, combina las etiquetas de apariencia de su persona con etiquetas positivas y negativas en todo el servidor (cuando sea compatible). El resultado llega como una galería multimedia Discord con detalles de generación, incluidos los usuarios o personas a los que se hace referencia.

## Personalizar etiquetas
<!-- anchor: tag-customization -->

Cada fuente de etiqueta se puede editar en su lugar con un modal precargado:

- **`/config` > `Persona` > `Detalles de generación de imágenes`**: las etiquetas `Apariencia Física` de la persona seleccionada (cómo se ve). Requiere el permiso Administrar servidor.
- **`/personal config`**: tus propias etiquetas de apariencia, que se aplican cada vez que una generación de imágenes hace referencia a ti. Te sigue en todos los servidores (consulta [Personalización](/es-419/features/knowledge/personalization/)).
- **`/config` > `Modelos` > `Valores de imagen`**: use `Editar positivo` y `Editar negativo` para configurar etiquetas predeterminadas agregadas o alejadas de cada generación. Las etiquetas negativas solo se aplican cuando el backend admite mensajes negativos. Al enviar un cuadro vacío se restablecen los valores predeterminados integrados.

Por defecto, TomoriBot intenta ilustrar los gestos juguetones del chat y de `/reward` y `/punish`.
Para omitir la imagen, elige `false` en `generate_image` al ejecutar el comando. Esto también
se aplica si una persona te devuelve el gesto. Cada intercambio incluye como máximo una imagen.
Si el primer gesto no tiene imagen y dejaste activada la opción, la primera respuesta puede
agregar una. Cada comando nuevo inicia otro intercambio.

- Abre `/providers` o `/personal providers` y elige `Cambiar modelo de imagen predeterminado`.
  Con `Automático`, TomoriBot usa el modelo de texto a imagen que hayas activado más recientemente.
- En `/config` > `Modelos` > `Valores de imagen`, elige `Cambiar fragmento de estilo predeterminado`.
  Para usar otro estilo en un solo gesto, búscalo por nombre o propósito en `style_snippet`.

Para reducir el consumo del servicio, TomoriBot pide imágenes más pequeñas para los gestos
si el modelo lo permite. Cada imagen generada con la clave del servidor consume
una unidad de tu cuota de imágenes. Estos ajustes solo se aplican a los gestos. Las demás
imágenes conservan su modelo, estilo y tamaño habituales.

TomoriBot dibuja a ambos participantes en una imagen horizontal y varía las poses, los objetos
y las expresiones. Por ejemplo, en `/punish bonk` puede usar un martillo de juguete, uno de acero
o un mazo de madera. En `/reward feed` y al dar de comer en el chat, hay una excepción.
Solo cuando ambos participantes quedarían sin rostro, TomoriBot dibuja únicamente la comida
en una imagen cuadrada.

Si no tienes etiquetas de apariencia ni una imagen de referencia que pueda usar, TomoriBot puede
enviar tu avatar del servidor a un proveedor de imágenes compatible. Si no configuraste uno, usa
tu avatar global de Discord. Con el nivel de privacidad `Completo`, omite ambos. NovelAI usa
una descripción de texto por personaje para distinguir sus apariencias.

Si aparece una figura sin rostro, presiona `¿Y quién es ESE?` debajo de la imagen para encontrar
los ajustes de apariencia correspondientes.

Si quien hizo el gesto indicó un motivo, cualquiera que vea el gesto puede presionar `Motivo`
para leerlo durante un máximo de 30 días, incluso si no hay imagen.

Si falla la generación de la imagen, TomoriBot publica el gesto de todas formas. Presiona
`Error de imagen` para recibir una explicación privada. Los detalles están disponibles hasta
por 15 minutos. Si el proveedor envió más información y usaste tu propia clave, puedes leerla
con `Ver error completo`. Si usaste la clave del servidor, necesitas el permiso `Administrar servidor`.

## Fragmentos de estilo
<!-- anchor: style-snippets -->

En ambos modos de `/generate image`, usa `style_snippet` para buscar estilos guardados por nombre
o propósito. Elige uno y describe la escena. Con `Escribir mi propia idea`, TomoriBot aplica el
fragmento directamente a tu prompt.

En el chat puedes pedirle «Dibuja una estación tranquila con el estilo Tarde de lluvia».
TomoriBot también puede elegir un estilo según su descripción en el chat o si dejas
`style_snippet` en blanco en el modo automático. En ambos casos, agrega el fragmento a las
etiquetas positivas predeterminadas del servidor.

Los administradores del servidor pueden guardar hasta 24 estilos en `/config` > `Modelos` >
`Valores de imagen`. Cualquier miembro del servidor puede usarlos. Los nombres conservan las
mayúsculas y minúsculas originales, pero `Tarde de lluvia` y `tarde de lluvia` se refieren al
mismo estilo.

El modelo de chat ve el nombre de cada estilo y cuándo usarlo. El proveedor de imágenes recibe
las etiquetas o el texto del fragmento elegido. Los administradores del servidor pueden leer el
texto completo en el editor y en las exportaciones de configuración.

## Búsqueda de etiquetas
<!-- anchor: tag-lookup -->

Con **Búsqueda en Danbooru** activada (`/config` > Plugins > Herramientas disponibles), ella puede buscar la etiqueta exacta y el atuendo de un personaje antes de dibujar, para que "mi OC con el atuendo de Ryza" vista a tu OC con la ropa de Ryza. Consulta [Búsqueda de etiquetas de Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

Ella busca etiquetas con mayor precisión con el preajuste de instrucción del sistema `Default + Image Generation Expert` (`/config` > Comportamiento > Comportamiento general), que también le indica cómo ordenar las etiquetas de anime y cuándo redactar en prosa. `/generate image` en modo Auto también puede buscar etiquetas.

## Configuración

1. Configura un modelo de imagen con `/config` > `Modelos` > `Cambiar modelos`.
2. Activa `Generación de imágenes` en `/config` > `Plugins` > `Herramientas disponibles`.
3. Pregúntale en el chat o ejecuta `/generate image`.

## Compatibilidad con proveedores

La generación de imágenes nativas está disponible en Google, Vertex AI, Vertex AI Express, OpenRouter, Z.ai, NVIDIA NIM y NovelAI (estilo anime). Para ver la tabla completa de proveedores, consulta [Proveedores y modelos](/es-419/features/setup-administration/providers-and-models/#supported-providers).

Para la generación local en tu propio hardware a través de ComfyUI, consulta [Configuración: ComfyUI](/es-419/self-hosting/local-endpoints/setup-comfyui/).
