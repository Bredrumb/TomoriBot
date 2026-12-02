---
title: "Búsqueda web y lectura de URL"
sidebar:
  order: 2
---

TomoriBot prueba los motores de búsqueda en el siguiente orden y usa el primer resultado exitoso. Omite los motores que no están disponibles o no admiten la categoría solicitada y prueba el siguiente si una búsqueda falla.

| Orden | Motor de búsqueda | Disponibilidad y cobertura |
|---|---|---|
| 1 | Brave | Requiere una clave de API de Brave configurada en `/providers`. Admite búsquedas de texto, imágenes, video y noticias. |
| 2 | SearXNG | Servidor opcional de autoalojamiento. Admite esas categorías, además de artículos académicos, código, archivos y música. |
| 3 | OpenRouter Search | Disponible en turnos de OpenRouter con credenciales guardadas. Admite texto, noticias, artículos académicos y código. Las búsquedas usan créditos de OpenRouter, incluso con un modelo de chat gratuito. |
| 4 | DuckDuckGo | No requiere clave de API; solo busca texto. Los límites de frecuencia o las comprobaciones de bots aún pueden hacer que una búsqueda falle. |

Por ejemplo, si Brave no está disponible o falla, TomoriBot prueba SearXNG, luego OpenRouter y DuckDuckGo cuando admiten la búsqueda. Las búsquedas de imágenes y video no pueden recurrir a DuckDuckGo.

:::tip
Establece un límite de uso en tu panel de Brave para controlar los costos de búsqueda.
:::

SearXNG y Crawl4AI son servidores opcionales de autoalojamiento; Crawl4AI agrega recuperación de páginas renderizadas por un navegador. Consulta [Autoalojamiento](/self-hosting/).
