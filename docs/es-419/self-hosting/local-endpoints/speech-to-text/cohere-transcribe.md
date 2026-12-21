---
title: "Transcripción con Cohere Transcribe"
sidebar:
  order: 4
aiGenerated: true
---

Ejecuta conversión de voz a texto rápida para TomoriBot con [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), un modelo pequeño de pesos abiertos.

TomoriBot se conecta a él mediante el endpoint de transcripción de audio compatible con OpenAI (`POST /v1/audio/transcriptions`) que sirve la imagen vLLM de Cohere.

## Requisitos

- Una GPU NVIDIA con Docker y NVIDIA Container Toolkit. La imagen vLLM no tiene modo de CPU.
- Habla en uno de sus 14 idiomas: alemán, árabe, chino (mandarín), coreano, español, francés, griego, inglés, italiano, japonés, neerlandés, polaco, portugués o vietnamita.

## Configuración

Inicia el servidor con la imagen vLLM de Cohere:

```bash
docker run -d --name cohere-asr --gpus all --ipc host -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e VLLM_USE_V2_MODEL_RUNNER=1 \
  -e VLLM_MAX_AUDIO_DECODE_DURATION_S=4000 \
  -e VLLM_MAX_AUDIO_CLIP_FILESIZE_MB=700 \
  -e VLLM_MAX_AUDIO_DECODE_BYTES=536870912 \
  vllm/vllm-openai:cohere-asr-v2 \
  CohereLabs/cohere-transcribe-2.0-nano-vllm \
  --served-model-name cohere-transcribe-2.0-nano \
  --trust-remote-code \
  --gpu-memory-utilization 0.9
```

El primer inicio descarga el modelo. Ejecuta `docker logs -f cohere-asr` y espera a que aparezca `Application startup complete`. La URL del endpoint es la raíz del servidor, por ejemplo `http://127.0.0.1:8000`.

`--gpu-memory-utilization` es la fracción de memoria de la GPU que reserva vLLM. Bájala, por ejemplo a `0.3`, si la misma GPU también ejecuta tu modelo de chat o de TTS.

## Registrar en TomoriBot

Ejecuta `/providers`, elige `Agregar nuevo punto de conexión personalizado` y usa la compatibilidad de API de transcripción:

- Compatibilidad de API: `openai-compatible-transcription`
- `endpoint_url`: la raíz de tu servidor

Después de guardar la conexión, selecciónala y usa su lista desplegable de modelos para agregar `cohere-transcribe-2.0-nano` como modelo de transcripción. Fija `Idioma sugerido` en el idioma que hablas, como `es` o `en`: el modelo detecta mal el idioma en fragmentos de menos de 4 segundos, y la mayoría de los turnos del chat de voz duran eso o menos.

Luego abre `/config` > Modelos > `Cambiar modelos` para seleccionar y activar el endpoint registrado.

## Usar transcripciones

Después del registro, TomoriBot transcribe los archivos adjuntos de audio en segundo plano y agrega el texto al contexto del chat. Usa `/config` > Comportamiento > Comportamiento de avisos solo si también quieres que las transcripciones se publiquen de forma visible en el chat.
