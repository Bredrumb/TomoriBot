---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Gemini Live es una llamada individual. Gemini escucha tu voz directamente y responde en voz alta
como la persona que elijas. No requiere modelos separados de transcripción y voz. Necesitas una
clave de Google con acceso a Gemini Live 1.

## Iniciar una llamada con Gemini Live
<!-- anchor: start-a-live-call -->

1. Activa Google como proveedor personal de texto para usar tu propia clave de Gemini. El servidor
   puede cubrir el costo con su clave de Google si sus ajustes y los tuyos lo permiten.
2. Activa `Mensajes y chat de voz` y concede al bot los permisos que se indican en la
   [configuración](/features/capabilities/voice-chat/setup/#set-up-the-server).
3. Entra a un canal de voz sin otras personas y ejecuta `/voice join mode:Live`. Elige un alter
   de la lista `persona` o deja el campo en blanco para hablar con la persona principal.
   Antes de hablar, espera el aviso de que Gemini ya te escucha.

Elige la voz de la persona en `/config` > `Persona` > `Voz` > `Voz de Live`, o deja el campo
vacío para usar la voz predeterminada de Google. Puedes interrumpir una respuesta o escribir con
`/voice say`. La llamada termina si ejecutas `/voice leave`, sales del canal o entra otra persona.

Si el servidor paga la llamada, se aplica su enfriamiento del chat. Si empiezas a hablar durante
el enfriamiento, la llamada sigue abierta, pero Gemini no escucha ese turno. Revisa el chat del
canal de voz para ver cuándo puedes intentarlo de nuevo. Espera y repite lo que dijiste. Si usas
`/voice say`, solo tú ves el aviso.

## Qué sabe Gemini
<!-- anchor: what-gemini-knows -->

Gemini se guía por los diálogos de ejemplo de la persona y conoce sus memorias del servidor y
las memorias personales que permites usar. Todo ello cuenta para el costo de cada turno. Coloca
tus diálogos de ejemplo favoritos al principio, porque solo caben los primeros 8000 caracteres.
Ejecuta `/voice refresh` para cargar los cambios o las memorias guardadas durante la llamada.

Con las herramientas activadas, Gemini puede buscar en la web, leer una página, programar un
recordatorio, leer o publicar en un canal de Discord, o colgar. Si lee un canal privado, ejecuta
`/voice refresh` antes de pedirle que publique en otro lugar.

Si activas `Transcripciones de voz`, el chat del canal muestra lo que dijiste y la parte de cada
respuesta que alcanzaste a escuchar. TomoriBot puede guardar memorias a largo plazo de la llamada
si el modelo de texto para voz y Gemini Live se pagan del mismo modo. Por ejemplo, puedes usar
tus propias claves para ambos.
