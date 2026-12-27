---
title: "Configurar el chat de voz"
sidebar:
  label: "Configuración"
  order: 1
aiGenerated: true
---

TomoriBot puede unirse a un canal de voz del servidor, escuchar a todos los presentes y responder
en voz alta como la persona principal o un alter. Las llamadas en modo Predeterminado o Mínimo
usan tres modelos. Uno transcribe lo que dices, otro escribe la respuesta y el tercero la lee en
voz alta. Cada modelo puede ejecutarse en un servicio alojado o en tu propia computadora.

## Demostración
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[Mira la demostración en YouTube](https://youtu.be/aT7w9wrhPQ8)

## Configurar el servidor
<!-- anchor: set-up-the-server -->

1. En `/providers`, agrega las claves o los puntos de conexión que quieras usar.
2. En `/config` > `Modelos` > `Cambiar modelos`, selecciona un modelo de respuesta, un modelo de
   `Voz a texto` que entienda tu idioma y un modelo de `TTS (Diseño de voz)` o
   `TTS (Clon de voz)`.
3. En `/config` > `Persona` > `Voz`, guarda una voz para cada persona a la que quieras llamar.
   Según el modelo de voz, puedes usar una descripción escrita, una muestra de referencia
   o una voz con nombre.
4. En `/config` > `Plugins` > `Herramientas disponibles`, activa `Mensajes y chat de voz`.
5. Concede al bot los permisos `Ver el canal`, `Conectar`, `Hablar` y `Enviar mensajes` en el canal
   de voz. Concede también `Gestionar webhooks` si quieres transcripciones escritas.

Para las llamadas en modo Predeterminado o Mínimo, quienes gestionan el servidor pueden definir
un modelo de respuesta, un prompt o una nota de contexto para cada canal de voz en
`/config` > `Canales` > `Excepciones de canal`. Si quien habla usa una clave personal para las
respuestas de texto, su modelo tiene prioridad. Si la persona elegida tiene un modelo propio,
este también tiene prioridad sobre el del canal.

[Gemini Live](/features/capabilities/voice-chat/gemini-live/) usa su propio modelo para las
llamadas individuales.

## Usar tus propios modelos
<!-- anchor: set-up-for-your-own-use -->

Una vez configurado el servidor, cualquier miembro puede usar sus propias claves para su parte
de la llamada. TomoriBot usa tus modelos para escucharte y responderte. Los demás participantes
conservan sus propios ajustes. Si el servidor exige claves personales, configúralas antes de
entrar a la llamada.

1. En `/personal providers`, agrega tus claves o puntos de conexión.
2. En `/personal config` > `Modelos` > `Cambiar modelos`, selecciona un modelo de respuesta, un
   modelo de `Voz a texto` y un modelo de `TTS (Diseño de voz)` o `TTS (Clon de voz)`. Si dejas
   algún modelo sin seleccionar, se usa el del servidor, salvo que el servidor exija tus propias
   claves.
3. En `/personal config` > `Modelos` > `Alternativas`, usa `Respaldo al modelo del servidor` para
   elegir si se usa el modelo del servidor cuando falla tu proveedor.

## Elegir modelos de voz
<!-- anchor: choose-speech-models -->

Google, OpenRouter, ElevenLabs y Vertex AI ofrecen modelos de voz alojados. Consulta
[Voz: TTS y STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech) para ver qué
ofrece cada uno.

| Modelo de voz a texto | En una llamada |
|---|---|
| ElevenLabs Scribe v3 y v2, Google Gemini 3.5 Transcribe | Transcribe mientras hablas y se cobra con la tarifa en tiempo real al propietario de la clave en uso |
| Puntos de conexión personalizados compatibles con OpenAI que admiten transcripción manual en tiempo real | Transcribe mientras hablas |
| Vertex AI, OpenRouter, otros puntos de conexión personalizados | Transcribe cada segmento después de que haces una pausa |

Si falla una solicitud de transmisión, TomoriBot transcribe el segmento guardado en una sola solicitud.

Los motores locales se ejecutan en tu propia computadora y no tienen cargos por uso. Un motor
con transmisión en tiempo real empieza a hablar antes de tener lista toda la frase, así que
escuchas la respuesta antes.

### Motores locales de texto a voz
<!-- anchor: local-text-to-speech -->

| Motor | Clonación de voz | Diseño de voz | Idiomas | Transmisión en llamadas |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | Sí | Sí | Inglés, mandarín | Sí |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | Sí | No | [Consulta el proyecto original](https://github.com/Zyphra/ZONOS3-Mini#readme) | Sí |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | Sí | Sí | Varios idiomas | Solo NVIDIA |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | Sí | Sí | 30 idiomas | Sí |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | Sí | No | Varios idiomas | Sí |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | Sí | No | 9 idiomas | Se activa por separado |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | Sí | Inglés, chino | Varios idiomas | No |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | Sí | No | Inglés | No |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/) (v5 Small, v4.1) | Sí | Sí | Japonés | No |

Escucha muestras y compara velocidades en la [comparación de motores de TTS](/self-hosting/local-endpoints/text-to-speech/comparison/).

### Motores locales de voz a texto
<!-- anchor: local-speech-to-text -->

| Motor | Idiomas | Transcribe mientras hablas |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | Varios idiomas | Sí |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | Varios idiomas | No, espera a que hagas una pausa |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | Varios idiomas | No, espera a que hagas una pausa |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14 idiomas | No, espera a que hagas una pausa |

Si alojas el bot por tu cuenta, un [detector local de fin de turno](/self-hosting/local-endpoints/turn-detection/)
lo ayuda a reconocer cuándo terminaste de hablar.

Para usar tus propios motores con el bot alojado, registra una dirección a la que el bot pueda
acceder por HTTPS público, por ejemplo, mediante un [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Iniciar tu primera llamada
<!-- anchor: start-your-first-call -->

Entra a un canal de voz y ejecuta `/voice join`. Para llamar a un alter, elígelo en la lista
`persona`. TomoriBot prepara los tres modelos y te avisa en una respuesta privada cuando
está lista. Consulta
[Hablar en una llamada](/features/capabilities/voice-chat/talking-in-a-call/) para saber cómo
seguir, o [Solución de problemas](/features/capabilities/voice-chat/troubleshooting/) si no responde.
