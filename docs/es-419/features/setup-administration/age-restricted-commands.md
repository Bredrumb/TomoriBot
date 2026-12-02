---
title: "Comandos con restricción de edad"
sidebar:
  order: 3
---

TomoriBot mantiene su categoría de comandos exclusivos para adultos `/nsfw` detrás de la
barrera de edad integrada de Discord, oculta hasta que decides activarla. Esta página explica
cómo acceder a ella y dónde funciona.

TomoriBot no añade un filtro de contenido al chat, las imágenes ni los videos generados. Lo que un modelo puede generar depende del proveedor y del modelo. La generación de imágenes y video también depende de los ajustes de capacidad del servidor; no está limitada por la categoría `/nsfw`. Otras funciones pueden tener sus propias restricciones, como la [búsqueda de Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

## Activar comandos con restricción de edad

1. En Discord, abra `User Settings` > `Privacy & Safety`.
2. Activa `Allow access to age-restricted commands in apps`. Debes tener 18 años o más.
3. Ejecuta comandos con restricción de edad en canales marcados como `Age-Restricted Channel`. Para marcar un canal, haga clic derecho en él, seleccione `Edit Channel` y active `Age-Restricted Channel` (requiere permiso para administrar canales).

Si un comando está restringido y el canal no está marcado como restringido por edad, Discord no mostrará ni permitirá ejecutar el comando.

:::tip
`/nsfw` está limitado a administradores de forma predeterminada y también contiene las rutas de personas NSFW. `/nsfw persona default` enumera los preajustes NSFW y `/nsfw persona import` acepta una persona marcada como NSFW; los comandos `/persona` normales los ocultan o rechazan.
:::

## Qué está controlado

- **Ajustes de contenido NSFW**: `/nsfw jailbreaks` activa o desactiva soluciones alternativas
  para filtros de contenido del proveedor demasiado estrictos. Consulta
  [Ajuste del comportamiento](/es-419/features/chatting-personality/behavior-tweaking/#salida-sin-censura).

El contenido con restricción de edad es solo para usuarios adultos: úsalo con responsabilidad y
sigue las [Normas de la comunidad](https://discord.com/guidelines) de Discord. En `/help`, elige
Comportamiento y luego `Comandos con restricción de edad`, para ver el mismo recorrido en
Discord.
