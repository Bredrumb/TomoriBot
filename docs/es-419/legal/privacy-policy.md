---
title: Política de privacidad
description: Qué datos lee, comparte y conserva la versión oficial alojada de TomoriBot y cómo puedes eliminarlos.
---

Aviso de traducción: Esta traducción se proporciona para tu comodidad. La versión en inglés controla en caso de conflicto.

Última actualización: 2026-12-10

Cuando TomoriBot responde en un canal de Discord, puede leer tus mensajes recientes aunque nunca uses un comando ni pagues una suscripción. Los administradores del servidor deben informar a los miembros sobre el bot y esta política. Quienes alojan sus propias copias controlan sus instalaciones.

Para solicitudes de privacidad, contacta a la persona que administra el bot en `privacy@tomoribot.app`.

## Qué datos lee y conserva el bot

Para responder, TomoriBot lee mensajes recientes, contenido multimedia pertinente, detalles del servidor y del canal, y la información disponible sobre la actividad en Discord. No guarda un historial completo del chat. Después de responder, puede conservar los siguientes datos.

- **Configuración y memorias.** Guardamos identificadores de Discord, perfiles, preferencias, recordatorios, memorias personales y del servidor, ajustes de las personas y archivos que los usuarios agregan, incluidos documentos en los que se pueden hacer búsquedas, imágenes, muestras de voz y transcripciones. La memoria a corto plazo, si se activa, guarda resúmenes. El bot u otro miembro puede guardar datos sensibles sobre ti en una memoria a largo plazo.
- **Personalización.** Conservamos datos de búsqueda derivados de las memorias y registramos cuándo se recuperó cada memoria. Esos datos se eliminan junto con la memoria. Las memorias que no se usan pueden caducar para dejar espacio. Las que los propios miembros agregan o editan se conservan hasta que se eliminen. Cuando una persona del bot inicia una conversación, registramos qué persona la inició, en qué canal, a qué miembro mencionó, cuál era su objetivo (que puede mencionar a ese miembro) y si alguien respondió. Cuando se permiten las menciones de las personas del bot, las interacciones recientes influyen en la elección del miembro al que se menciona.
- **Uso y errores.** Guardamos totales de uso y contamos las acciones realizadas en la configuración por cuenta, servidor y día. Esos conteos identifican el control utilizado y omiten el valor ingresado. Los registros de errores pueden contener identificadores, comandos, datos de tiempo y parte de una solicitud fallida. Los registros pueden incluir instrucciones para el modelo, mensajes recientes y memorias. Para poder volver a consultar el contenido multimedia generado, el bot guarda las instrucciones para generar imágenes y videos, así como las transcripciones de voz que no se publicaron, con los identificadores de los mensajes correspondientes.
- **Cuentas y pagos.** Guardamos las credenciales y direcciones de servicios que proporcionas, las conexiones entre canales y las credenciales de suscripción que administramos. Las credenciales se almacenan cifradas. Para ofrecer los beneficios de Patreon, vinculamos tus identificadores de Discord y de membresía. Guardamos tu nivel, estado de pago, fechas, patrocinios, asignación, gasto y detalles de las solicitudes, como el modelo, la hora y el costo. Patreon gestiona los datos de pago. Una vez vinculadas las cuentas, no conservamos tu token de inicio de sesión de Patreon.

## Quién recibe tus datos y por qué

Los proveedores que elijan tú o tu servidor reciben los mensajes, los detalles de la persona del bot, los archivos o el audio de voz que se necesiten para la solicitud. Un proveedor de búsqueda web puede recibir consultas y su contexto. El proveedor que busca en memorias o documentos guardados puede recibir su texto y el último mensaje, incluso si otro proveedor redacta la respuesta. Antes de que una persona del bot mencione a un miembro, el modelo del servidor puede recibir el nombre, la actividad y las memorias personales recientes de ese miembro, según su configuración de privacidad.

Discord entrega los mensajes. Los miembros con permiso para exportar una persona del bot pueden publicar su muestra de voz y su transcripción como parte de un paquete público de esa persona. Las salas de Matrix conectadas comparten mensajes con el canal de Discord vinculado. Patreon confirma la membresía. OpenRouter y sus proveedores de modelos procesan las solicitudes cubiertas por la suscripción y verificamos el gasto con OpenRouter. Los proveedores de alojamiento y almacenamiento conservan los datos necesarios para que el bot funcione. No vendemos datos personales.

El servicio funciona en Finlandia. Las copias de recuperación se guardan en Alemania y la persona que administra el servicio accede a él desde Filipinas. Discord y los proveedores de membresías y de IA pueden procesar datos en Estados Unidos u otros países. Escríbenos por correo para saber qué garantías se aplican a una transferencia de datos y cómo obtener una copia de ellas.

Usamos los datos para ofrecer las funciones solicitadas y los beneficios de pago según nuestro acuerdo contigo. Nuestros intereses legítimos son permitir las conversaciones en el servidor, proteger el servicio, evitar abusos y asignaciones duplicadas, corregir fallos y saber qué controles resultan difíciles de usar. Puedes oponerte a este tratamiento por correo electrónico. Cuando un administrador activa el bot, no da su consentimiento en nombre de todos los miembros.

## Cuánto tiempo conservamos los datos

| Registros | Cuándo los eliminamos |
|---|---|
| Configuración, archivos y memorias guardados, y conteos vinculados a una cuenta | Cuando se eliminan los datos asociados, según las reglas de memoria descritas arriba. De forma predeterminada, los resúmenes de memoria a corto plazo caducan tras 90 días de inactividad. |
| Claves de proveedores y servicios opcionales que proporcionas | Después de 90 días sin intentos de solicitudes autenticadas. Las respuestas fallidas cuentan como actividad. Para las claves sin usar, el plazo comienza cuando las agregas o reemplazas. Las que ya existían tienen 90 días desde el inicio del seguimiento. Eliminar una clave del bot no la revoca en el proveedor. |
| Registros de rendimiento, identificadores de mensajes del bot, instrucciones para generar contenido multimedia y texto de voz | En un plazo de 30 días. Los registros de errores se conservan durante 90 días. |
| Conversaciones que inician las personas del bot | Los registros de actividad se conservan durante 30 días y el objetivo de la persona hasta 90 días. El último registro de cada canal se conserva hasta que otro lo reemplaza, sin el miembro mencionado ni el tema. |
| Inicios de sesión y actualizaciones de membresía de Patreon | De forma predeterminada, los registros de inicio de sesión completados o vencidos pueden eliminarse después de una hora. Las actualizaciones caducan a los 30 días de forma predeterminada. |
| Suscripciones | Los vínculos, los patrocinios, el acceso y las claves administradas se mantienen mientras las cuentas estén vinculadas. Conservamos el uso detallado durante 90 días o hasta el fin del período pagado actual, lo que ocurra después. Tras la desvinculación, conservamos solo ciertos identificadores de membresía y totales durante 90 días contados desde la fecha más reciente entre la desvinculación, el fin del período pagado y la eliminación de la clave administrada. Los registros necesarios para una disputa concreta o una obligación legal pueden conservarse por más tiempo. |
| Copias de seguridad | Las copias de recuperación suelen reemplazarse en unas cuatro semanas. Si falla una copia o su verificación, las anteriores pueden conservarse más tiempo. Las copias incluidas en una instantánea del proveedor de alojamiento pueden conservarse hasta que esa instantánea caduque o se elimine. Las copias manuales de recuperación o migración se eliminan al finalizar ese trabajo. |

## Tus opciones y derechos

- Usa `/personal config` para configurar la visibilidad de tus mensajes, el uso de memorias y las menciones de las personas del bot. Revisa o elimina memorias con `/personal memories` o `/memories`. Usa `/personal export` para exportar configuración y memorias.
- `/personal nuke` borra tu configuración personal, memorias, claves, conteos de uso y los recordatorios que creaste o que se crearon para ti. Se mantienen tus preferencias de exclusión por privacidad. Si quieres seguir sin recibir menciones de las personas del bot, vuelve a desactivarlas. Las memorias y documentos compartidos se conservan sin indicar tu autoría. **Si otra persona guardó información sobre ti, puedes escribirnos directamente para pedir que la eliminemos**, incluso si nunca usaste el bot.
- Los administradores pueden ejecutar `/nuke` antes de quitar el bot del servidor. Si solo lo quitan, los datos del servidor se conservan por si vuelven a invitarlo. Para acceder a tus registros de suscripción, desvincularlos o borrarlos, envíanos una solicitud por correo electrónico. La desvinculación pone fin al acceso y a los patrocinios, borra los datos locales de uso detallado y solicita la eliminación de la clave administrada. Cancela los cobros en Patreon.
- Según la legislación que te corresponda, por ejemplo en el Espacio Económico Europeo (EEE), el Reino Unido o Suiza, puedes solicitar acceso a tus datos, su rectificación o eliminación, la restricción del tratamiento o una copia portátil. También puedes oponerte al tratamiento o presentar una reclamación ante tu autoridad local. Consulta el [directorio de autoridades del EEE](https://www.edpb.europa.eu/about-edpb/our-members_en), la [Oficina del Comisionado de Información del Reino Unido](https://ico.org.uk/make-a-complaint/) o la [Comisión Nacional de Privacidad de Filipinas](https://privacy.gov.ph/file-a-complaint/).

El servicio está destinado a quienes cumplen la edad mínima que Discord exige en su país (al menos 13 años). Algunas funciones exigen una edad mayor. Si tenemos datos de alguien que no cumple la edad mínima, escríbenos por correo electrónico y los eliminaremos. Anunciamos los cambios importantes en el [servidor de soporte de Discord](https://discord.gg/bjCfHm9QsB) o en el repositorio del proyecto y actualizamos la fecha al inicio de esta política. Consulta los [Términos de servicio](/legal/terms-of-service/).
