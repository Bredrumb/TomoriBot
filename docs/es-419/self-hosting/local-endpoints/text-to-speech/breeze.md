---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) clona y diseña voces en inglés y mandarín. Puedes agregar sonidos como una risa dentro del guion o describir la interpretación por separado. La [licencia del modelo](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) cubre la investigación y el autoalojamiento no comercial.

## Iniciar el servidor
<!-- anchor: start-the-server -->

1. Descarga la compilación Vulkan para Windows o Linux desde la [página de lanzamientos](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases). Descomprímela y usa la carpeta que contiene `breeze-server`.
2. Descarga `breeze-tts-2-q4_k.gguf` de los [archivos GGUF](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main) en la misma carpeta. La guía oficial estima unos 3 GB de VRAM para Q4_K y unos 4 GB para Q8_0.
3. Inicia el servidor en esa carpeta.

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

El servidor precompilado usa Vulkan en GPUs compatibles de NVIDIA, AMD e Intel. Agrega `--cpu` para forzar la inferencia por CPU. Si TomoriBot se ejecuta en el mismo host en desarrollo, incluye `127.0.0.1:8137` en `ALLOW_PRIVATE_NETWORK` y registra `http://127.0.0.1:8137`.

Para un bot remoto, coloca Breeze detrás de un proxy inverso autenticado. El servidor en sí no tiene autenticación ni limitación de tasa. Reenvía `GET /health` y `POST /v1/audio/speech`. Si usas el [perfil de TTS de Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/), cambia la ruta de TTS a `^/(health|v1/audio/speech)$` para Breeze. Usa la URL raíz del proxy e ingresa un token de autenticación si el proxy requiere uno.

## Registrar Breeze

1. En `/providers` o `/personal providers`, elige `+ Agregar nuevo punto de conexión personalizado`. Ingresa la URL raíz del servidor y elige `Breeze TTS 2 (C++)` en `Compatibilidad de API`.
2. En esa conexión, agrega un modelo de `Voz`. Deja `Modo de fuente de voz` en `Automático` para usar tanto la clonación como el diseño de voz, o elige un único modo para reservar el otro para otro motor.

Para un registro del servidor, agregar el modelo de voz activa los modos que admite. Cambia de motor en `/config` > `Modelos` > `Cambiar modelos`. Asigna una muestra o una descripción de voz en `Persona` > `Voz` para respuestas automáticas de voz.

Para usar Breeze en una llamada, asigna la muestra o la descripción a la persona principal y sigue la [guía de configuración de llamadas de voz](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). Breeze transmite audio a medida que lo genera en los modos Predeterminado y Mínimo.

Para un registro personal, selecciona el punto de conexión en la opción `model` de `/generate voice-message` y proporciona `voice_sample` o `voice_design` en la misma invocación. Los materiales de voz de la persona almacenados en el servidor permanecen con el destino de voz configurado del servidor.

## Clonar una voz y dirigir la interpretación

Breeze usa un clip de referencia limpio y su transcripción exacta. Ingresa la transcripción cuando agregues una muestra a la biblioteca del servidor o cuando se abra el formulario de `/generate voice-message` para un clip subido.

Si la muestra guardada no tiene transcripción, TomoriBot usa la siguiente fuente de voz disponible de la persona. Cuando Breeze está ocupado, TomoriBot vuelve a intentarlo dos veces durante las llamadas. Para los mensajes de voz, reintenta durante unos 16 segundos como máximo.

Usa `[laugh]`, `[sigh]`, `[cough]` o `[clears throat]` en un guion en inglés. En mandarín, usa `[笑]`, `[叹气]`, `[咳嗽]` o `[清嗓子]`. Para la interpretación de toda la línea, usa `Dirección de interpretación`. Por ejemplo, ingresa `Whisper the whole sentence softly` allí y pon solo el diálogo en el guion.
