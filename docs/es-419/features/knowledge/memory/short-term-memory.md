---
title: "Memoria a corto plazo"
sidebar:
  order: 5
aiGenerated: false
---

TomoriBot lee los mensajes recientes en el canal activo. La memoria a corto plazo (STM) amplía esto manteniendo
un contexto de trabajo temporal:

- **Contexto del canal:** Refuerza el tema o la situación en curso en el canal actual.
- **Contexto entre canales:** Recuerda conversaciones recientes de otros canales, y entre servidores cuando el
  recuerdo entre servidores está habilitado.

TomoriBot conserva memoria a corto plazo de las conversaciones en las que participa. La configuración del servidor habilita los resúmenes automáticos de forma predeterminada, con un resumen cada 10 respuestas. El resumen se ejecuta en segundo plano como una solicitud separada al mismo modelo, por lo que tu respuesta llega sin esperarlo. La solicitud adicional se factura a la misma clave de API que la respuesta, incluida tu clave personal si la usaste.

Las respuestas habladas usan el historial reciente de la llamada. Contribuyen a la memoria a corto plazo del canal de voz para chats de texto posteriores y actualizan su resumen con la mitad de frecuencia que las respuestas escritas.

Los resúmenes automáticos funcionan con el uso de herramientas desactivado y con modelos que no pueden llamar herramientas. El proveedor debe admitir resúmenes de conversación. NovelAI aún puede recordar la memoria a corto plazo y usar resúmenes que edites manualmente.

La memoria a corto plazo caduca tras un periodo de inactividad. Si optas por no participar en `/personal config`, tus mensajes quedan excluidos de ella.

La memoria a corto plazo reciente y la memoria que contiene contenido de otros canales se ubican justo arriba de los
cuatro turnos de diálogo más recientes. La memoria más antigua de este canal permanece arriba de la conversación en
el ajuste predeterminado. Una profundidad menor configurada puede mantener el contenido más cerca del mensaje más
reciente. Consulta [Dentro del prompt](/features/knowledge/inside-the-prompt/) para ver el diseño completo.

## Ejemplo entre canales

- **Canales públicos:** Hablas sobre una recomendación de álbum con TomoriBot en `#music`. Unos minutos más tarde en
  `#general`, le preguntas qué álbum sugirió. Debido a que respondió en `#music`, recuerda ese contexto en `#general`.
- **Canales privados:** De forma predeterminada, la STM de un canal privado permanece allí. Esto se
  aplica a resúmenes, campos de memoria y mensajes recientes sin procesar, incluido el recuerdo en
  otro canal privado. Los canales privados aún recuerdan la STM de los canales públicos.

Los canales que restringen la visualización mediante permisos de Discord son privados automáticamente. Los hilos privados
y los hilos en canales privados también son privados. Los administradores pueden marcar canales de texto públicos
como privados en `/config` > `Canales` > `Reglas de canal`.

`Uso compartido de STM de canales privados` en ese panel está en `Bloqueado` de forma predeterminada. Elegir `Permitido` permite
que la STM salga de los canales privados y puede exponer conversaciones privadas en otros lugares. Esta configuración nunca
habilita registros de pensamiento ni herramientas entre canales que tengan como objetivo canales privados. Tu consentimiento
para el recuerdo entre servidores sigue siendo necesario para recordar entre servidores, y el servidor de origen controla si la
STM de sus canales privados puede salir.

## Administrar la memoria a corto plazo
<!-- anchor: managing-short-term-memory -->

Abre `/memories` > `Corto plazo` en el canal que quieras editar. Selecciona una persona y elige `Editar Memoria a Corto Plazo` para agregar o corregir su resumen o los campos individuales de memoria. También puedes abrir el mismo editor desde `/config` > `Persona` > `Memorias`. Editar en un servidor requiere el permiso `Administrar servidor`. Puedes editar tu propia conversación de mensaje directo.

La lista debajo del editor permite a los administradores del servidor revisar o borrar las entradas activas entre canales. Los administradores del servidor pueden cambiar la frecuencia con la que se actualizan los resúmenes, establecer instrucciones propias para el resumidor o desactivar los resúmenes automáticos en `/config` > `Comportamiento` > `Memoria avanzada`.
`/refresh` borra la memoria del canal actual.

Usa `{@userId}` en un resumen o categoría para insertar el apodo actual específico de esa persona
cuando TomoriBot lo recuerde. Consulta [Macros de prompt](/features/prompt-macros/#refer-to-a-specific-discord-user).
