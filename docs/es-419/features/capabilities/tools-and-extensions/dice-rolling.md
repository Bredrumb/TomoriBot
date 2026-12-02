---
title: "Tirada de dados"
sidebar:
  order: 5
---

Usa `/roll` para juegos de mesa y roleplay, o pídele a TomoriBot que tire dados durante una conversación. El comando admite notación como `3d4`, `d20` y `2d6+3`, incluida la ventaja y desventaja para un solo d20.

La opción `visibility` controla quién recibe el resultado:

| Opción | Visibilidad en el canal | Contexto de chat del bot |
|---|---|---|
| `Público` (predeterminado) | Todos | Excluido |
| `Oculto` | Solo quien tira | Excluido |
| `Público + Bot` | Todos | Incluido en el historial reciente |

`Público + Bot` no inicia una respuesta de IA. Las personas también pueden comunicarle al bot el resultado de una tirada no compartida.

Los administradores del servidor pueden controlar si TomoriBot tira dados con `Tirada de dados` en `/config` > `Plugins` > `Herramientas disponibles`. Esto no afecta a `/roll`. Sus propias tiradas son públicas y se incluyen en el contexto de la conversación.
