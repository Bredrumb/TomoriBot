---
title: "Búsqueda web y lectura de URL"
sidebar:
  order: 2
---

TomoriBot prueba los motores de búsqueda en el siguiente orden y usa el primer resultado exitoso. Omite los motores que no están disponibles o no admiten la categoría solicitada y prueba el siguiente si una búsqueda falla.

| Orden | Motor de búsqueda | Disponibilidad y cobertura |
|---|---|---|
| 1 | Brave | Usa la clave de API de Brave de `/providers` o, si no hay una, la del entorno de ejecución del bot. Admite búsquedas de texto, imágenes, video y noticias. |
| 2 | SearXNG | Servidor opcional de autoalojamiento. Admite esas categorías, además de artículos académicos, código, archivos y música. |
| 3 | OpenRouter Search | Disponible en turnos de OpenRouter con credenciales guardadas. Admite texto, noticias, artículos académicos y código. Las búsquedas usan créditos de OpenRouter, incluso con un modelo de chat gratuito. OpenRouter las realiza a través de Exa, que conserva las consultas según [su propia política](https://exa.ai/privacy-policy). |

Por ejemplo, si Brave no está disponible o falla, TomoriBot prueba SearXNG y luego OpenRouter, si este admite la búsqueda. Si ninguno de los tres está configurado, solo puede buscar en la web a través de un MCP de búsqueda.

:::tip
Establece un límite de uso en tu panel de Brave para controlar los costos de búsqueda.
:::

SearXNG y Crawl4AI son servidores opcionales de autoalojamiento; Crawl4AI agrega recuperación de páginas renderizadas por un navegador. Consulta [Autoalojamiento](/self-hosting/).

### Usar otro proveedor de búsqueda

Puedes conectar un proveedor que ofrezca un MCP de búsqueda. Agrega la URL de su servidor como se describe en [Servidores MCP](/features/capabilities/tools-and-extensions/mcp-servers/).

| Proveedor | URL del servidor | Acceso |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | No requiere clave; el uso gratuito tiene un límite de solicitudes |

El `Tipo de servidor` que elijas determina cómo funciona ese MCP junto con los motores indicados arriba:

- `Búsqueda web` reemplaza todas las búsquedas integradas, incluidas las de imágenes, video y noticias. Solo puede haber un MCP de este tipo activado. Los motores indicados arriba toman su lugar [cuando falla](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails), así que una consulta todavía puede llegar a Brave.
- `Uso general` mantiene la búsqueda integrada, y la persona elige entre esa y la del MCP.

Estas búsquedas pueden consumir muchos más tokens, porque la persona lee completos los resultados del MCP. En las pruebas con Exa, cada búsqueda devolvió unos 27,000 caracteres.
