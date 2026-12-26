---
title: "Hablar en una llamada"
sidebar:
  order: 2
aiGenerated: true
---

Cuando TomoriBot esté en tu canal de voz, puedes empezar a hablar. Escucha a todos, decide cuándo
responder y puede buscar en la web, leer canales o programar recordatorios mientras conversan.
Completa primero la [configuración](/features/capabilities/voice-chat/setup/).

## Iniciar, mover o terminar una llamada
<!-- anchor: start-move-or-end-a-call -->

Ejecuta `/voice join` y elige un valor para `mode`. Quédate en el canal de voz hasta que termine
la preparación. Preparar modelos alojados puede consumir cuota o créditos del proveedor.

| Opción | Qué hace |
|---|---|
| `mode` | `Predeterminado (más lento, pero permite buscar en la web y más)` puede usar herramientas. `Mínimo (más rápido, sin herramientas)` omite las herramientas y las búsquedas en documentos del servidor. `Live (Gemini, una persona)` inicia [Gemini Live](/features/capabilities/voice-chat/gemini-live/). |
| `channel` | Envía a TomoriBot a otro canal de voz o mueve una llamada en curso. |
| `persona` | Elige un alter de la lista o escribe su nombre completo. Deja el campo en blanco para iniciar una llamada con la persona principal. |
| `stay` | Con `true`, se queda conectada cuando salen todos. De lo contrario, se va cuando pasan cinco minutos con solo bots en el canal. |
| `nudges` | Con `false`, deja de sacar temas de conversación por su cuenta. |
| `whitelist_bot` | Permite que otra cuenta de TomoriBot participe en la conversación. |
| `diagnostics` | Publica un [informe de latencia](/features/capabilities/voice-chat/troubleshooting/#latency-report) al terminar la llamada. |

Cuando llamas a un alter, Discord sigue mostrando el nombre y el avatar de la persona principal
en el canal de voz. Si mueves o actualizas la llamada, sigues hablando con la misma persona.
Para cambiar de persona, ejecuta `/voice leave` e inicia otra llamada.

Al mover la llamada, se conservan los valores de `stay`, `nudges` y `diagnostics` salvo que los
cambies. La conversación reciente también pasa al nuevo canal. Con el nivel de privacidad
`Ninguno`, el saludo puede mencionar una actividad de Discord que compartas, como la canción que
escuchas en Spotify. TomoriBot omite el saludo si no hay nadie que pueda escucharla.

Usa `/voice leave` para terminar la llamada, o pídele que cuelgue. Cualquiera en la llamada puede
moverla o terminarla. Los moderadores con `Mover miembros` o `Gestionar servidor` pueden hacerlo
sin estar en la llamada. Desconectarla desde Discord también termina la llamada. Si hay un corte
breve de red, la persona retoma la conversación donde la dejó.

## Hablar con ella
<!-- anchor: talk-with-her -->

- **A solas.** Habla sin usar una palabra de activación. Si necesitas más tiempo para pensar, di
  «hold on» o «ちょっと待って».
- **En grupo.** Sigue la conversación y decide cuándo responder. Si tiene dudas, suele quedarse
  callada. Puede consumir créditos de texto al decidir incluso si no responde.
- **Para llamar su atención** o pedirle que use una herramienta en el modo
  `Predeterminado (más lento, pero permite buscar en la web y más)`, di su nombre al principio o
  al final de lo que digas. Por ejemplo, «Mirri, ¿qué opinas?». Durante unos seis segundos
  después de su respuesta, puedes seguir hablando sin repetir su nombre.
- **Interrúmpela** en cualquier momento hablando, o escribe con `/voice say` desde la llamada.

Saluda a quienes se unen y se da cuenta cuando alguien se va.

Si el enfriamiento del chat del servidor te bloquea, un aviso en el chat del canal de voz indica
cuándo volver a intentarlo y desaparece al terminar el enfriamiento. En llamadas grupales muestra
tu nombre visible sin mencionarte. Con `/voice say`, aparece en tu respuesta privada al comando.

### Temas de conversación espontáneos
<!-- anchor: spontaneous-topics -->

Durante una pausa, la persona puede sacar un tema de conversación. Cualquiera puede responder sin
decir su nombre. Di «be quiet» para que deje de intervenir hasta que le hables de nuevo, o usa
`nudges:false` para toda la llamada. La [`Locuacidad`](/features/chatting-personality/natural-nudges/)
determina con qué frecuencia interviene. Elige `En silencio` para desactivar esas intervenciones.
Pueden consumir créditos de texto y voz de alguien que esté escuchando.

### Dos cuentas de TomoriBot en una llamada
<!-- anchor: two-tomoribots-in-one-call -->

Ejecuta `/voice join` en cada cuenta y selecciona la otra en `whitelist_bot`. Ponles nombres
distintos para dirigirte a una a la vez. Se turnan cuando haces preguntas abiertas y pueden
responderse hasta cuatro veces antes de esperar a que intervengas. Di «guys, stop» o
«二人とも待って» para pausarlas, y «go on» para que sigan.

## Hablar desde un canal de texto
<!-- anchor: talk-from-a-text-channel -->

En una llamada en modo Predeterminado o Mínimo, responde a la persona o usa sus palabras de
activación en cualquier canal de texto. Si mencionas al bot directamente, te diriges a la persona
principal, incluso durante una llamada con un alter. La persona que está en la llamada responde
en voz alta y puede ver las imágenes de tu mensaje si su modelo las admite. Si no puede
reproducir su voz, responde por escrito.

Si no estás en ningún canal de voz, puedes pedirle que transmita un mensaje. Por ejemplo,
«Mirri, diles a quienes están en tu llamada que la cena está lista». Para hacerlo, necesita
`Mensajería entre canales` y permisos para conectarse y hablar en ese canal.

## Pedirle que haga algo
<!-- anchor: ask-her-to-do-things -->

Usa el modo `Predeterminado (más lento, pero permite buscar en la web y más)` con las
herramientas correspondientes activadas.

- **Buscar algo.** «Mirri, ¿cómo está el clima en Tokio?». Puede decir algo breve mientras busca.
- **Leer un canal.** «Mirri, acabo de publicar una foto de un gato en general». Lee hasta
  10 publicaciones recientes. Solo lee un canal privado si todos los participantes pueden leerlo.
- **Publicar un mensaje.** «Mirri, manda un saludo a general». Funciona en canales públicos
  donde tanto tú como la persona pueden publicar.
- **Programar un [recordatorio](/features/capabilities/scheduled-tasks/).** Cuando llega la hora,
  lo dice en voz alta. Si ya saliste de la llamada, lo envía al chat del canal de voz.
- **Usar los
  [MCP](/features/capabilities/tools-and-extensions/mcp-servers/#mcps-in-voice-calls) del servidor.**
  «Mirri, ¿qué sigue en nuestro tablero de tareas?». Todos en la llamada oyen la respuesta.

## Transcripciones, privacidad y memoria
<!-- anchor: transcripts-privacy-and-memory -->

Activa `Transcripciones de voz` en `/config` > `Comportamiento` > `Comportamiento de avisos` para
mostrar lo que dicen todos en el chat del canal de voz. El ajuste está desactivado de forma
predeterminada. Si lo activas durante una llamada, inicia otra o muévela a otro canal para ver
las transcripciones.

Si alguien tiene el nivel de privacidad `Completo`, TomoriBot no entra al canal. Si esa persona
entra después, TomoriBot sale. Quienes tienen el nivel `Parcial` pueden participar. Sal del
canal de voz antes de cambiar tu privacidad en `/personal config`.

Las respuestas habladas quedan en la memoria a corto plazo del canal de voz aunque las
transcripciones estén desactivadas. Cuando termina una llamada, la persona puede guardar
[memorias a largo plazo](/features/knowledge/memory/long-term-memory/) si el servidor lo permite.
Para responder rápido, omite el razonamiento y usa solo tus propias memorias personales.
