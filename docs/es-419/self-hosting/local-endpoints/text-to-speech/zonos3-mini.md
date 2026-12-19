---
title: "ZONOS3-Mini"
---

ZONOS3-Mini habla con la voz de una grabación de referencia. TomoriBot puede usar la misma muestra de la persona para mensajes de voz y llamadas en modo predeterminado y mínimo. Gemini Live usa su propio preajuste de voz.

## Conectar el servidor

1. Inicia un servidor ZONOS3-Mini siguiendo las [instrucciones del proyecto](https://github.com/Zyphra/ZONOS3-Mini#readme). La dirección predeterminada en la misma máquina es `http://127.0.0.1:1919`.
2. En `/providers`, agrega un punto de conexión de voz personalizado con compatibilidad de API `openai-compatible-tts`. Introduce la URL base del servidor y su token si tiene autenticación. Para un bot de desarrollo en loopback, incluye el host y el puerto en `ALLOW_PRIVATE_NETWORK`. En Docker, usa la dirección accesible desde el contenedor del bot.
3. Agrega un modelo de voz. Puedes darle un nombre para Discord o dejar el ID en blanco. Al guardar la conexión, TomoriBot lee el ID del modelo de `GET /v1/models` y comprueba si el servidor admite subir voces o tiene el servicio auxiliar de referencias. Para detectar un punto de conexión existente, edita y guarda su conexión en `/providers`. En `/config` > `Modelos` > `Cambiar modelos`, selecciona el modelo para `TTS (Clon de voz)`.
4. En `/config` > `Persona` > `Voz`, elige una persona y selecciona una muestra de referencia, o usa `+ Añadir muestra` para subir una grabación limpia de una sola persona. Si también configuraste Diseño de voz, elige `Clon de voz` como fuente preferida para usar la grabación.

## Probar la voz

Usa `/generate voice-message` con la muestra guardada de la persona. Con un servidor estándar, TomoriBot envía el clip a Zonos la primera vez y guarda el ID de voz para futuros mensajes y llamadas. Si instalaste el servicio auxiliar de referencias, TomoriBot guarda la voz codificada. Un clip adjunto al comando se usa solo para ese mensaje.

Para una llamada, asigna la muestra a la persona principal y sigue la [configuración del chat de voz](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). La primera llamada puede tardar más mientras Zonos procesa el clip durante la preparación. Las llamadas transmiten audio PCM y los mensajes solicitan WAV.

## Preparar voces de referencia completas

Si frases cortas generadas desde una muestra resultan ininteligibles, activa la codificación de referencias en el host de Zonos. El servicio auxiliar opcional de TomoriBot usa `zac-encoder-cli`, `zac-encoder.gguf` y `ssl-teacher.gguf`. Codifica hasta los primeros 60 segundos de una muestra guardada. TomoriBot conserva los códigos junto a la muestra para esa conexión. Las llamadas y los mensajes de voz pueden seguir usando la voz después de un reinicio de Zonos.

1. Usa una imagen de Zonos que incluya `zac-encoder-cli`. Desde la copia local de TomoriBot, compila el servicio auxiliar con esa imagen.

   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```

2. Asigna a `ZONOS_HELPER_TOKEN` en tu terminal el token de tipo bearer que usas para esta conexión de voz. Monta la carpeta que contiene ambos archivos del codificador e inicia el servicio auxiliar.

   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```

   Para codificar con CPU, compila a partir de tu imagen para CPU, omite `--gpus all` y usa `--device cpu`. Si Zonos está instalado de forma nativa, agrega `zac-encoder-cli` a `PATH` y ejecuta `python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`.
3. En el host de voz, dirige `/tomori/zonos/v1` y sus subrutas al servicio auxiliar en el puerto 1920. Conserva las rutas de Zonos en el puerto 1919 y reenvía el token al servicio auxiliar. Si tu URL base es `https://tts.example.com/speech`, dirige `https://tts.example.com/speech/tomori/zonos/v1` y sus subrutas al servicio auxiliar. Quita el prefijo `speech` antes de reenviar la solicitud. Para un Cloudflare Tunnel, coloca la regla de la ruta auxiliar antes de la regla general de voz y conserva la autenticación en ambas.
4. Edita y guarda la conexión en `/providers` con su token. Usa `/voice join` o genera un mensaje de voz con una muestra guardada. En el primer uso, TomoriBot sube el WAV y consulta el estado de la codificación. En llamadas, verás un aviso de preparación. El servicio auxiliar procesa un solo clip a la vez. Si está procesando otra voz, inténtalo cuando esté lista.

Los códigos locales se guardan en `data/voice-samples/` junto al WAV. Para S3 o GCS, dale al bot permiso para leer, escribir, listar y eliminar objetos bajo el prefijo de las muestras de voz. Al eliminar una muestra también se eliminan sus códigos guardados. Un archivo adjunto de un solo uso se sube a Zonos por la ruta habitual.

## Dirección de interpretación

Si el servidor anuncia control de estado de ánimo en `GET /v2/controls`, la persona puede elegir uno para cada respuesta hablada. Para probarlo, abre `/generate voice-message`, usa el mismo guion dos veces y escribe `calm` y luego `excited` en `Dirección de interpretación (opcional)`. También puedes elegir `happy`, `sad` y `angry`. Deja el campo vacío para escuchar la voz sin ese control. Después de cambiar el paquete de control del servidor, guarda la conexión de nuevo en `/providers`.

Un clip de referencia guardado tiene prioridad sobre un ID de voz introducido en una versión anterior. Una persona que solo tenga una voz integrada anterior puede seguir usándola. Si Zonos pierde un clip registrado después de reiniciarse, TomoriBot lo registra de nuevo en la siguiente solicitud.

Si la síntesis funciona con una voz integrada pero falla con una muestra, comprueba que tu proxy inverso permita `POST /v2/speakers` y reenvíe `X-TTS-Session-ID` tanto al registrar como en `POST /v1/audio/speech`. Consulta la [API HTTP de Zonos](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
