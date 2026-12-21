---
title: "Voz: TTS y STT"
sidebar:
  order: 3
---

TomoriBot puede enviar mensajes de voz y transcribir archivos adjuntos de audio. El texto a voz (TTS)
le da voz a la persona. La conversión de voz a texto (STT) convierte tu audio en palabras que la
persona puede responder. Para hablar en vivo en un canal de voz, consulta
[Configurar el chat de voz](/features/capabilities/voice-chat/setup/).

## Texto a voz
<!-- anchor: text-to-speech -->

Pídele a la persona un mensaje de voz o usa `/generate voice-message`. Envía como máximo un mensaje
de voz por respuesta.

| Para | Ve a |
|---|---|
| Permitir mensajes de voz | `/config` > `Plugins` > `Herramientas disponibles` > `Mensajes y chat de voz` |
| Configurar la voz de la persona | `/config` > `Persona` > `Voz` |
| Elegir los modelos TTS del servidor | `/config` > `Modelos` > `Cambiar modelos` > `TTS (Diseño de voz)` o `TTS (Clon de voz)` |
| Elegir tus propios modelos TTS | `/personal config` > `Modelos` > `Cambiar modelos` |
| Administrar muestras de voz | `/config` > `Modelos` > `Parámetros y voces TTS` |

:::tip
Usa `voice_design` o `voice_sample` en `/generate voice-message` para probar una voz en un solo
mensaje sin cambiar la voz guardada de la persona.
:::

### Tipos de voz
<!-- anchor: voice-types -->

| Tipo | Se crea a partir de | Ejemplo |
|---|---|---|
| Diseño de voz | Una descripción escrita | "una voz cálida y suave" |
| Clon de voz | Una grabación de referencia | Un clip limpio de una sola persona hablando |

Cada tipo necesita un modelo compatible. Cuando una persona tiene ambos, TomoriBot prueba primero la
grabación. Para preferir la descripción, cambia `Priorizar fuente de voz` a `Diseño de voz` en
`/config` > `Persona` > `Voz`. Si la grabación no se puede leer o el proveedor de clonación falla,
TomoriBot prueba la descripción una vez, y los proveedores podrían cobrar ambos intentos. Elegir una
fuente o un modelo de forma explícita omite este reintento.

Las personas sincronizadas con una voz predefinida pueden hablar en cuanto seleccionas un modelo
compatible. Después de asignar tu propia grabación, elige la referencia predefinida del personaje en
el selector de voz para volver a ella. Las tarjetas de persona exportadas conservan la descripción y
la prioridad, pero no incluyen las grabaciones.

### Proveedores
<!-- anchor: tts-providers -->

| Proveedor | Diseño de voz | Clon de voz | Detalles |
|---|---|---|---|
| Google Gemini, Vertex AI | Sí | No | [Voz y audio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | Sí | Sí | [Voz y audio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | No | Sí | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| Motores locales | Algunos | Sí | [Guías de texto a voz](/self-hosting/local-endpoints/text-to-speech/) |

Si tu modelo personal falla, TomoriBot usa el modelo del servidor cuando el respaldo del servidor
está activado. Un modelo elegido para un solo mensaje nunca recurre a otro.

## Voz a texto
<!-- anchor: speech-to-text -->

Un modelo de transcripción convierte los archivos adjuntos de audio y los mensajes de voz en texto
que la persona puede usar.

| Para | Ve a |
|---|---|
| Elegir el modelo del servidor | `/config` > `Modelos` > `Cambiar modelos` > `Voz a texto` |
| Dejar de transcribir con la clave del servidor | Elige `- Ningún modelo` en esa casilla |
| Elegir tu propio modelo | `/personal config` > `Modelos` > `Cambiar modelos` > `Voz a texto` |
| Mostrar transcripciones en el chat | `/config` > `Comportamiento` > `Comportamiento de avisos` > `Transcripciones de voz` |

| Proveedor | Modelos |
|---|---|
| Google Gemini, Vertex AI | Modelos de transcripción de Gemini |
| OpenRouter | Cualquier modelo de transcripción, agregado con su ID de modelo en `/providers` |
| ElevenLabs | `scribe_v3` (predeterminado), `scribe_v2` |
| Motores locales (solo en el servidor) | [Guías de voz a texto](/self-hosting/local-endpoints/speech-to-text/) |

Al agregar la clave de un proveedor alojado, se elige su modelo predeterminado si nada más está
transcribiendo. El proveedor cobra cada mensaje de voz que transcribe. Tu propio modelo usa primero
tu clave y luego el modelo del servidor si el respaldo del servidor está activado. Para la
transcripción durante las llamadas, consulta
[Configurar el chat de voz](/features/capabilities/voice-chat/setup/#choose-speech-models).

`Transcripciones de voz` está desactivado de forma predeterminada, y TomoriBot sigue usando las
transcripciones exitosas en la conversación. Mientras esté desactivado, cada transcripción se guarda
en caché durante dos horas. Si el mensaje sigue en el chat reciente después de ese tiempo, o después
de un reinicio, la transcripción se puede cobrar de nuevo.
