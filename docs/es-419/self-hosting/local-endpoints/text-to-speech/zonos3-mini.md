---
title: "ZONOS3-Mini"
---

ZONOS3-Mini habla con la voz de una grabación de referencia.

## Conectar el servidor

1. Inicia un servidor ZONOS3-Mini siguiendo las [instrucciones del proyecto](https://github.com/Zyphra/ZONOS3-Mini#readme). La dirección predeterminada en la misma máquina es `http://127.0.0.1:1919`.
2. En `/providers`, agrega un punto de conexión de voz personalizado con compatibilidad de API `openai-compatible-tts`. Introduce la URL base del servidor y su token si tiene autenticación. Para un bot de desarrollo en loopback, incluye el host y el puerto en `ALLOW_PRIVATE_NETWORK`. En Docker, usa la dirección accesible desde el contenedor del bot.
3. Agrega un modelo de voz. Puedes darle un nombre para Discord o dejar el ID en blanco. Al guardar la conexión, TomoriBot lee el ID del modelo de `GET /v1/models` y comprueba si admite subir voces en `GET /v2/capabilities`. Para detectar un punto de conexión existente, edita y guarda su conexión en `/providers`. En `/config` > `Modelos` > `Cambiar modelos`, selecciona el modelo para `TTS (Clon de voz)`.
4. En `/config` > `Persona` > `Voz`, elige una persona y selecciona una muestra de referencia, o usa `+ Añadir muestra` para subir una grabación limpia de una sola persona. Si también configuraste Diseño de voz, elige `Clon de voz` como fuente preferida para usar la grabación.

## Probar la voz

Usa `/generate voice-message` con la muestra guardada de la persona. TomoriBot envía el clip a Zonos la primera vez y guarda el ID de voz para esa muestra y punto de conexión. Los mensajes posteriores lo reutilizan. Un clip adjunto al comando se usa solo para ese mensaje.
