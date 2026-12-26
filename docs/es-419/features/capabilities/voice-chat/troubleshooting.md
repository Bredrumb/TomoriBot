---
title: "Solución de problemas del chat de voz"
sidebar:
  label: "Solución de problemas"
  order: 4
aiGenerated: true
---

Resuelve problemas con llamadas que no arrancan, personas que no responden o respuestas que
tardan en llegar.

## Reiniciar la conversación
<!-- anchor: reset-the-conversation -->

Si la persona se repite o da respuestas extrañas, ejecuta `/voice refresh` mientras estés en la
llamada. Olvida lo que ocurrió en la llamada hasta ese momento, incluido su saludo y la memoria a
corto plazo del canal de voz, y espera a que hables o escribas. El comando publica una
confirmación. La lista negra del servidor bloquea `/voice refresh` y `/voice leave`, incluso
para los moderadores.

## Si la llamada no arranca o la persona no responde
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join` indica que faltan ajustes.** Sigue las indicaciones del aviso privado.
  Comprueba que haya espacio en el canal y que ni tú ni el bot estén silenciados por el servidor.
- **`Acceso a la activación` bloquea la llamada.** Pídele a un administrador del servidor que abra
  `/config` > `Comportamiento` >
  [Acceso a la activación](/features/setup-administration/server-moderation/#trigger-access). Si
  el servidor limita los canales, la lista debe incluir el canal de voz aunque ejecutes
  `/voice join` desde un canal de texto permitido. Si la persona elegida tiene su propia
  lista en `Personas`, agrega el canal de voz ahí también. Si el servidor limita los roles,
  necesitas tener uno de los permitidos. Los límites siguen vigentes aunque actives `Responder siempre`.
- **Solo tu cuenta está bloqueada.** Pídele a un administrador del servidor que revise en
  `/moderation` > `Lista negra de usuarios` si tu cuenta está en la lista negra del servidor o
  si la persona a la que quieres llamar te silenció o bloqueó.
- **La privacidad bloquea la llamada.** Todos los participantes deben elegir `Parcial` o
  `Ninguno` en `/personal config` > `Privacidad`. Quienes prefieran conservar el nivel
  `Completo` pueden salir del canal de voz antes de que comience la llamada.
- **Un modelo falla durante la preparación.** Revisa el modelo elegido, su clave y la cuota o
  los créditos que te quedan. Si usas una voz de referencia, comprueba los requisitos de
  muestra y transcripción del motor. Inicia los motores locales y espera a que estén listos. Si
  falla la preparación, cualquier llamada en curso sigue activa.
- **Puedes escribir, pero tu micrófono no funciona.** Usa `/voice say` mientras tanto. Comprueba
  que Discord detecte tu micrófono, que tu configuración de privacidad permita que el bot te
  escuche y que tu modelo de voz a texto admita tu idioma.

Si alojas el bot en Docker, consulta la [solución de problemas de voz en Docker](/self-hosting/docker-compose/#voice-troubleshooting).

## Las respuestas tardan demasiado
<!-- anchor: replies-are-too-slow -->

El modelo de respuesta suele ser el que más tarda. Revisa primero ese modelo. Un
[informe de latencia](#latency-report) muestra qué paso tarda más.

- **Elige un modelo de respuesta rápido.** Los modelos pequeños y rápidos, como DeepSeek Flash
  en DeepSeek o Claude Haiku en Anthropic, responden antes que los modelos más grandes. Las
  respuestas habladas ya omiten el razonamiento.
- **Ejecuta el modelo de respuesta por tu cuenta.** Un
  [modelo local](/self-hosting/local-endpoints/setup-local-llm/) en una GPU potente evita la
  espera de enviar la solicitud a un servicio alojado.
- **Elige una voz con transmisión en tiempo real.** Una voz que
  [transmite durante la llamada](/features/capabilities/voice-chat/setup/#local-text-to-speech)
  empieza a hablar antes de que esté lista toda la frase. Las demás voces terminan de generar
  cada frase antes de reproducirla.
- **Transcribe mientras hablas.** Un
  [motor de voz a texto](/features/capabilities/voice-chat/setup/#local-speech-to-text) que
  transcribe mientras hablas te ahorra la espera al terminar de hablar.

## Informe de latencia
<!-- anchor: latency-report -->

Concede al bot el permiso `Adjuntar archivos` en el canal de voz e inicia con
`/voice join diagnostics:true`. Si la llamada termina o se mueve, TomoriBot publica
`voice-latency.md` en el chat de ese canal. El informe mide cuánto tarda cada paso desde que
dejas de hablar hasta el primer audio de la respuesta y enumera los modelos utilizados. Omite
lo que se dijo y quién lo dijo.

El informe no puede medir cuándo llega la primera palabra a tus altavoces. Mide ese tiempo
desde un cliente de Discord conectado a la llamada.
