---
title: "Generación de videos"
sidebar:
  order: 2
---

TomoriBot puede generar videos cortos a partir de una descripción o animar una imagen. Pídeselo en el chat o usa `/generate video`. Para convertir una imagen en video, usa la primera imagen del mensaje referenciado como fotograma inicial. Los modelos compatibles también pueden usarla como fotograma final para crear un bucle.

La compatibilidad con imágenes y bucles depende del modelo seleccionado. La generación puede tardar; TomoriBot publica el resultado cuando el proveedor termina. La opción `nsfw` lo oculta tras un spoiler de Discord sin cambiar los filtros de contenido del proveedor.

:::tip
No se pueden publicar videos de más de 25 MB. Si un clip supera el límite, intenta generar uno más corto.
:::

## Configuración y proveedores

Selecciona un modelo de video en `/config` > `Modelos` > `Cambiar modelos` y activa `Generación de video` en `/config` > `Plugins` > `Herramientas disponibles`. Google, OpenRouter y Z.ai admiten la generación de video; consulta [Proveedores y modelos](/features/setup-administration/providers-and-models/#supported-providers). Para la generación local, consulta [Configuración: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/).
