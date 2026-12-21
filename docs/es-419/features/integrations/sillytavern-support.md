---
title: "Compatibilidad con SillyTavern"
head:
  - tag: title
    content: "TomoriBot | Usa tarjetas de personaje de SillyTavern en Discord"
description: "Importa tarjetas de personaje y preajustes de prompt de SillyTavern a Discord con TomoriBot. Trae tus personajes existentes a tu servidor."
sidebar:
  order: 2
aiGenerated: true
---

TomoriBot puede importar recursos desde [SillyTavern](https://github.com/SillyTavern/SillyTavern): preajustes del Administrador de prompts (que controlan la estructura del prompt), tarjetas de personajes (la definición del personaje) y lorebooks (Character Books incrustados o archivos de world info independientes). Si nunca has usado SillyTavern, puedes saltarte esta página con tranquilidad.

## Importación de tarjetas de personaje

Trae un personaje de SillyTavern existente a Discord con `/persona import`, que convierte la tarjeta
automáticamente. Para crear en su lugar una nueva persona inspirada en el personaje, pasa la tarjeta a
`/persona generate`.

| Formato | Se reconoce por |
|---|---|
| Tarjeta PNG | Metadatos `chara` o `char` integrados |
| JSON estilo v2 | `name`, `description`, `first_mes` en el nivel raíz |
| JSON v3 | `spec: "chara_card_v3"` con un objeto `data` anidado |
| `.charx` (paquete de Character Card V3) | Un ZIP con `card.json`. Se omiten los iconos, sprites, audio y video incluidos; agrega un avatar en `/config` > `Persona` > `Identidad y personalidad` y sprites en `/config` > `Persona` > `Sprites` |

| Campo importado | Límite predeterminado |
|---|---|
| Cada campo de texto | 5000 caracteres |
| Atributos | 200 |
| Diálogos de ejemplo | 100 por lado |
| Palabras de activación | 100 |

Para el mapeo de campos y la conversión, consulta la
[arquitectura de soporte de tarjetas](/architecture/integrations/sillytavern/card-support/).

:::tip
El Character Book de una tarjeta se convierte en el [lorebook](/features/knowledge/memory/lorebooks/) de esa persona. Las entradas desactivadas permanecen desactivadas. Reimportar la tarjeta reemplaza todo el lorebook de la persona, incluidas las entradas que hayas agregado tú.
:::

## Exportación de tarjetas de personaje

Usa `/persona export` y elige un `output_format`:

| Formato | Se abre en | Incluye |
|---|---|---|
| `PNG compatible con SillyTavern` | SillyTavern | Avatar, personalidad, diálogos de ejemplo, prompt de la persona y lorebook de la persona. Sin activaciones, intervenciones, ajustes de voz ni límites de canal del lorebook |
| `Tarjeta de TomoriBot`, `JSON sin procesar` | TomoriBot | Todos los ajustes de persona de TomoriBot |
| `Paquete de TomoriBot` (ZIP) | TomoriBot | Ajustes de persona más sprites, multimedia de referencia de personaje y audio de referencia de voz asignado |

La tarjeta de SillyTavern no tiene saludo inicial, así que agrega uno en SillyTavern antes de iniciar
un chat.

## Preajustes de prompt
<!-- anchor: prompt-presets -->

Un preajuste del Prompt Manager de SillyTavern controla el orden y el diseño del prompt enviado al modelo. Abre `/config` > `Plugins` > `Preajustes de SillyTavern` para importar preajustes, alternar nodos individuales, cambiar preajustes activos o restaurar el formato predeterminado.

:::tip
Importar un preajuste con un nombre que ya existe reemplaza ese preajuste, incluidos los nodos que habías activado o desactivado, y activa el nuevo. Dale a cada variante un nombre distinto si quieres conservar ambas.
:::

### Qué controla un preajuste

- Orden del prompt y colocación de marcadores.
- Nodos de prompt personalizados
- Nodos posteriores a la historia y de inyección profunda.
- Estado inicial habilitado para nodos importados

### Lo que un preajuste no reemplaza

Un preajuste estructura el diseño del prompt; no reemplaza las fuentes de texto que lo completan:

- Instrucciones del sistema y campos de persona: `/config` > `Comportamiento` > `Comportamiento general`, `/config` > `Persona` > `Avanzado` y `/config` > `Persona` > `Identidad y personalidad`.
- Historial de chat en vivo, contexto del documento recuperado y entradas de lorebook activadas.
- Contexto automático: memorias del servidor, datos de emojis y stickers, listas de participantes y memorias a corto plazo.

### Cómo se mapean los bloques nativos

| Bloque nativo | Se completa desde |
|---|---|
| `main` | La excepción de prompt del canal, cuando está configurada |
| `charDescription` | `/config` > `Persona` > `Avanzado` |
| `charPersonality`, `dialogueExamples` | `/config` > `Persona` > `Identidad y personalidad` |
| `chatHistory` | Historial de mensajes del canal en vivo |
| `worldInfoBefore`, `worldInfoAfter` | Entradas del lorebook para esa ubicación y, después, el contexto del documento recuperado |

### Regla del prompt del sistema

Un preajuste importado activo controla por completo el prompt del sistema. El prompt integrado de
TomoriBot y tu prompt personalizado de `/config` > `Comportamiento` > `Comportamiento general` no se
envían, y los botones del prompt del sistema allí quedan bloqueados. Tu prompt personalizado vuelve
cuando desactivas el preajuste.

### Macros de preajuste
<!-- anchor: preset-macros -->

Usa [macros de preajuste](/features/prompt-macros/#sillytavern-preset-macros) para insertar
detalles de la persona, el mensaje más reciente del usuario o la hora del servidor en un nodo del preajuste.

### Instrucciones condicionales
<!-- anchor: conditional-instructions -->

Usa [condicionales de preajuste](/features/prompt-macros/#preset-conditionals) para elegir
instrucciones según un valor, como si la persona tiene una descripción.

### Notas de compatibilidad

- Los nodos deshabilitados en `prompt_order` permanecen inactivos hasta que se habilitan en `/config` > `Plugins` > `Preajustes de SillyTavern`. Los nodos vacíos y de solo comentarios nunca se envían.
- El orden de los marcadores es literal: colocar `chatHistory` delante de `dialogueExamples` coloca el historial de chat primero. Los marcadores de world info posicionan el lore de Always On; el lore activado, los documentos recuperados, la presencia y el reloj permanecen cerca de los cuatro turnos de diálogo más recientes. La memoria a corto plazo reciente o entre canales también permanece cerca de esos mensajes, o más cerca si está configurado.
- Las inyecciones posteriores al historial se fusionan con el historial de conversaciones existente en lugar de enviarse como mensajes independientes.
- No se admiten el posprocesamiento de expresiones regulares, los parámetros de muestreo definidos en el preajuste (temperatura, top-p) ni los preajustes en capas. Los preajustes de finalización de texto heredados se importan con los bloques exclusivos de ST eliminados.

En `/help`, elige `Plugins`, luego `Preajustes de SillyTavern`, para ver la guía en Discord. Para el procesamiento interno de preajustes, consulta la [arquitectura del sistema de preajustes](/architecture/integrations/sillytavern/preset-system/).
