---
title: "Tareas programadas"
sidebar:
  order: 2
---

Configura recordatorios para ti o programa anuncios recurrentes sin salir del chat. Pregúntale directamente al bot y ella creará la programación por ti. Las tareas programadas pertenecen a la persona activa.

Los recordatorios notifican al usuario objetivo cuando se activan, mientras que las tareas automáticas son acciones que la persona realiza por su cuenta a la hora programada.

## Crear una tarea

Dile qué programar en el chat:

```text
remind me to submit the report at 14:30
every Friday at 8pm, post a reminder that game night is starting
on the 31st of every month, remind me to pay rent
```

Ella analiza la hora solicitada y la recurrencia. Los recordatorios mencionan al usuario objetivo cuando se activan. Las tareas son acciones silenciosas que la persona lleva a cabo cuando llega el momento.

Una programación puede repetirse por minuto, hora o mes. Pide una cantidad de entregas o una hora límite para terminarla automáticamente. Si dices "recuérdame cada hora" sin indicar una hora de inicio, el primer recordatorio vence en una hora. Las programaciones por minuto y por hora también pueden usar una ventana diaria en la zona horaria del servidor, como de 09:00 a 17:00. Una activación fuera de la ventana pasa a su próxima apertura. Una programación mensual mantiene el mismo día y hora. En un mes que no tenga ese día, se ejecuta el último día del mes (el 30 de abril para el 31) y vuelve al 31 el mes siguiente.

## Zonas horarias

Las horas absolutas (como "a las 14:30" o "el viernes a las 8 p.m.") utilizan la zona horaria del servidor (`/config` > `Comportamiento` > `Comportamiento general`) de forma predeterminada. Si configuras tu propia zona horaria con `/personal config`, el bot convierte tu hora local automáticamente. "recuérdamelo a las 9 a. m." significa tus 9:00 a. m., incluso si el servidor está en otra zona horaria. Los tiempos relativos (como "en 2 horas") no dependen de zonas horarias y siempre son seguros.

Cuando un recordatorio se dirige a un usuario cuya zona horaria personal difiere de la del servidor, la confirmación muestra ambos relojes: la hora del servidor y la hora local del destinatario. Si una hora está mal etiquetada, corrígela con un mensaje de seguimiento o `/scheduled-task edit`.

## Administrar tareas

Dos comandos de barra te permiten revisar y ajustar las programaciones existentes:

- `/scheduled-task edit`: cambia el contenido de una tarea, la próxima hora de activación, el intervalo de repetición (en minutos, horas o meses), el límite de repeticiones o el objetivo del recordatorio. Ingresa un intervalo como `15m`, `2h` o `1mo`. Establécelo en `0` para una tarea de una sola vez. Borra el campo de límite para que se repita indefinidamente.
- `/scheduled-task remove`: elimina un recordatorio o tarea.

Ambos comandos abren un selector que enumera tus programaciones existentes por persona, hora, canal y recurrencia.

:::tip
Los miembros con `Gestionar servidor` ven todas las programaciones del servidor, y las entradas de otros miembros muestran a su creador. Todos los demás solo ven las suyas.

Pedirle a TomoriBot en el chat que elimine una programación sigue la misma regla: puedes eliminar las que tú creaste o las que te recuerdan a ti, y los miembros con `Gestionar servidor` pueden eliminar cualquiera.
:::

Un servidor puede almacenar hasta 100 recordatorios y tareas pendientes a la vez. Cuando esté lleno, TomoriBot te avisará en lugar de agregar otro; elimina los anteriores con `/scheduled-task remove` para liberar espacio.

Los administradores del servidor pueden desactivar `Tareas programadas` en `/config` > `Plugins` > `Herramientas disponibles`. Cuando se desactiva, no puede crear, cambiar ni eliminar programaciones en el chat. Las programaciones existentes siguen ejecutándose, y `/scheduled-task edit` y `/scheduled-task remove` continúan funcionando.

Cada vez que una programación que creaste se ejecuta en el modelo de IA del servidor, consume una de tus respuestas de texto de la [cuota](/features/setup-administration/server-moderation/#cost-control-quotas) del servidor. Si agotas tu cuota o la persona que elegiste está en la cárcel, los recordatorios te llegan como mensajes de texto sin IA. En vez de ejecutar una tarea, TomoriBot publica un aviso que te menciona. La siguiente ejecución mantiene su horario habitual.

Si un moderador te incluye en la lista negra, tus programaciones se pausan en silencio: las recurrentes omiten sus ejecuciones y se reanudan si te quitan de la lista negra, y las únicas que llegan a su hora se descartan.

## Recordatorios en una llamada de voz

Durante una llamada puedes pedirle que te recuerde estudiar en 20 minutos o que cuente un chiste en 10 minutos. Creará un recordatorio o tarea única en ese canal de voz. Las horas usan la zona horaria del servidor. Usa `/scheduled-task edit` o `/scheduled-task remove` para cambiarla.

Dirá el recordatorio en voz alta si sigue la misma llamada y estás allí y puedes escucharla. Si sales, te ensordeces o terminas la llamada antes de la entrega, llegará con una mención al chat del canal de voz. Una tarea para ella se ejecuta en voz alta si alguien en la llamada puede escucharla.

Si no respondes a un recordatorio hablado, volverá a preguntar después de 10 segundos y luego de otros 30 segundos. Las comprobaciones posteriores se espacian 1, 3, 5, 10, 20 y 40 minutos. Habla o usa `/voice say` para detenerlas. Si sales o termina la llamada mientras espera, enviará una vez más el recordatorio como un mensaje de texto sencillo con una mención en el chat del canal original.

## Cómo se entregan

Los recordatorios solo se marcan como completos después de que la entrega se realiza correctamente. Si se interrumpe la entrega, TomoriBot vuelve a intentarlo automáticamente sin alterar el cronograma recurrente.

Si la entrega falla repetidamente y alcanza el límite de reintentos, TomoriBot publica una advertencia con el contenido programado y el ID de la tarea. Los recordatorios de usuario fallidos hacen ping al objetivo para que no se pierda el recordatorio, mientras que las tareas automáticas fallidas no envían ping. Luego se eliminan las programaciones únicas, mientras que las programaciones recurrentes permanecen activas para la próxima aparición y se pueden administrar con `/scheduled-task edit` o `/scheduled-task remove`.

---

Para obtener más capacidades, consulta [Herramientas y extensiones](/features/capabilities/tools-and-extensions/built-in-tools/).
