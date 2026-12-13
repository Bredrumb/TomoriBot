---
title: "ZONOS3-Mini"
---

ZONOS3-Mini habla con la voz de una grabación de referencia. TomoriBot puede usar la misma muestra de la persona para mensajes de voz y llamadas en modo predeterminado y mínimo. Gemini Live usa su propio preajuste de voz.

## Conectar el servidor

1. Inicia un servidor ZONOS3-Mini siguiendo las [instrucciones del proyecto](https://github.com/Zyphra/ZONOS3-Mini#readme). La dirección predeterminada en la misma máquina es `http://127.0.0.1:1919`.
2. En `/providers`, agrega un punto de conexión de voz personalizado con compatibilidad de API `openai-compatible-tts`. Introduce la URL base del servidor y su token si tiene autenticación. Para un bot de desarrollo en loopback, incluye el host y el puerto en `ALLOW_PRIVATE_NETWORK`. En Docker, usa la dirección accesible desde el contenedor del bot.
3. Agrega un modelo de voz. Puedes darle un nombre para Discord o dejar el ID en blanco. Al guardar la conexión, TomoriBot lee el ID del modelo de `GET /v1/models` y comprueba si admite subir voces en `GET /v2/capabilities`. Para detectar un punto de conexión existente, edita y guarda su conexión en `/providers`. En `/config` > `Modelos` > `Cambiar modelos`, selecciona el modelo para `TTS (Clon de voz)`.
4. En `/config` > `Persona` > `Voz`, elige una persona y selecciona una muestra de referencia, o usa `+ Añadir muestra` para subir una grabación limpia de una sola persona. Si también configuraste Diseño de voz, elige `Clon de voz` como fuente preferida para usar la grabación.

## Probar la voz

Usa `/generate voice-message` con la muestra guardada de la persona. TomoriBot envía el clip a Zonos la primera vez y guarda el ID de voz para esa muestra y punto de conexión. Los mensajes y llamadas posteriores lo reutilizan. Un clip adjunto al comando se usa solo para ese mensaje.

Para una llamada, asigna la muestra a la persona principal y sigue la [configuración del chat de voz](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). La primera llamada puede tardar más mientras Zonos procesa el clip durante la preparación. Las llamadas transmiten audio PCM y los mensajes solicitan WAV.

Si el servidor anuncia control de estado de ánimo en `GET /v2/controls`, la persona puede elegir uno para cada respuesta hablada. Para probarlo, abre `/generate voice-message`, usa el mismo guion dos veces y escribe `calm` y luego `excited` en `Dirección de interpretación (opcional)`. También puedes elegir `happy`, `sad` y `angry`. Deja el campo vacío para escuchar la voz sin ese control. Después de cambiar el paquete de control del servidor, guarda la conexión de nuevo en `/providers`.

Un clip de referencia guardado tiene prioridad sobre un ID de voz introducido en una versión anterior. Una persona que solo tenga una voz integrada anterior puede seguir usándola. Si Zonos pierde un clip registrado después de reiniciarse, TomoriBot lo registra de nuevo en la siguiente solicitud.

Si la síntesis funciona con una voz integrada pero falla con una muestra, comprueba que tu proxy inverso permita `POST /v2/speakers` y reenvíe `X-TTS-Session-ID` tanto al registrar como en `POST /v1/audio/speech`. Consulta la [API HTTP de Zonos](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
