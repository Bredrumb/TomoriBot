---
title: Política de privacidad
description: Cómo TomoriBot oficial alojada recopila, usa y elimina tus datos.
aiGenerated: false
---

Aviso de traducción: Esta traducción se proporciona para tu comodidad. La versión en inglés controla en caso de conflicto.

Última actualización: 2026-10-22

Esta política cubre TomoriBot oficial alojada en Discord, incluido el uso personal, en servidores y las solicitudes patrocinadas. Si autoalojas TomoriBot, tú controlas tus datos; esta política no se aplica a tu copia.

## Resumen de privacidad

- TomoriBot lee mensajes recientes para responder y envía el contexto relevante al proveedor de IA seleccionado. Las grabaciones de conversaciones opcionales guardan extractos de mensajes después de que el propietario de la grabación confirma; el modo de mensajes circundantes puede incluir a otros participantes. La memoria a corto plazo opcional guarda resúmenes.
- Conservamos la configuración, las memorias y los archivos que tú o tu servidor elijan guardar. Algunas memorias del servidor pueden describir a miembros que no aportaron esa información.
- Las membresías de pago agregan vínculos de cuenta, patrocinios y registros de uso para proporcionar beneficios y controlar la asignación compartida. No recopilamos tu contraseña de Patreon ni datos de tarjetas.
- Puedes consultar o eliminar la mayoría de los datos guardados mediante comandos. Los registros de suscripción requieren una solicitud separada a soporte. Eliminar datos del bot no cancela los cobros de Patreon.

## 1) A quién cubre esta política

Incluye a los miembros cuyos mensajes lee TomoriBot, aunque nunca usen un comando. Los administradores deben informar a los miembros sobre el bot y esta política. Lee los documentos actuales con `/legal privacy-policy` y `/legal terms-of-service`, o consulta los [Términos de servicio](/legal/terms-of-service/).

## 2) Qué guardamos y para qué

Usamos los datos guardados para ofrecer las funciones que eliges, recordar tus preferencias, administrar el acceso de pago y mantener el servicio funcionando.

### 2.1) Tu cuenta y preferencias

Guardamos tu ID de usuario de Discord, elecciones de privacidad y los datos de perfil y preferencias que elijas guardar. También conservamos totales de uso para que puedas consultar estadísticas tuyas, del servidor y de sus personas. Las preferencias guardadas incluyen si las personas pueden mencionarte para iniciar una conversación (Menciones de personas).

### 2.2) Memorias y configuración del servidor

Conservamos memorias personales y del servidor, personalizaciones de personas, recordatorios y configuración del servidor para ofrecer las funciones que configures.

Cuando una persona inicia una conversación por su cuenta (Natural Nudges), registramos qué persona habló, el canal, si alguien respondió y el miembro al que mencionó. También guardamos el objetivo privado de la persona para esa conversación, que puede mencionar a ese miembro.

La memoria a corto plazo opcional guarda resúmenes de conversaciones. Otras memorias guardadas pueden describir a personas que no las escribieron. Permanecen hasta su eliminación, excepto que el decaimiento de memoria puede eliminar una memoria sin usar para hacer espacio cuando el bot guarda una nueva. Las memorias que alguien haya agregado o editado con `/memories` o `/personal memories` nunca se eliminan de esta forma.

El decaimiento de memoria se aplica a las memorias del servidor y personales. Si se configura un modelo de incrustación (embedding), almacenamos datos de búsqueda calculados a partir de cada memoria y registramos con qué frecuencia reciente apareció cada una en la conversación, para que el bot pueda recordar memorias relevantes. Los datos de búsqueda se eliminan junto con su memoria. La configuración de privacidad que detiene el uso de la memoria personal también mantiene esas memorias fuera de la búsqueda.

### 2.3) Claves de API y servicios conectados

Guardamos claves de API, direcciones de servicios y datos de autenticación que proporcionas para proveedores de IA, endpoints personalizados y servidores MCP, además de los vínculos entre canales de Discord y salas de Matrix. El servicio alojado también administra las credenciales de acceso por suscripción. Las credenciales guardadas están cifradas.

### 2.4) Archivos que guardas

Conservamos el texto y la información de los documentos de la base de conocimiento para que el bot pueda buscarlos. También guardamos imágenes de personas y, para clonar voces, muestras de voz y transcripciones.

### 2.5) Registros del servicio

Los registros de errores y rendimiento ayudan a investigar problemas. Pueden incluir IDs de Discord, nombres de comandos y detalles de errores, pero no conversaciones ni contenido de mensajes. También conservamos identificadores de mensajes para administrar los mensajes enviados por el bot.

### 2.6) Membresías y uso de suscripciones

Vincular Patreon conecta tu cuenta de Discord con tu membresía de Patreon. Recibimos de Patreon tu nivel, estado de pago y fechas de cobro para determinar tus beneficios.

Conservamos patrocinios, sus autorizaciones, totales de asignación y gastos, y detalles de solicitudes como modelo, función, costo, cantidad de tokens, hora e identificadores. El uso en un servidor patrocinado se asocia con ese servidor y se descuenta de la asignación del patrocinador.

Los registros temporales de inicio de sesión y actualización de membresía ayudan a proteger la vinculación y evitar actualizaciones duplicadas. Tus propios tokens de inicio de sesión de Patreon no se conservan después de la vinculación.

### 2.7) Grabaciones de conversaciones

Las [grabaciones de conversaciones](/features/setup-administration/conversation-recordings/) son opcionales y están limitadas al propietario de la grabación y al servidor. Tras la confirmación, un nuevo mensaje real del propietario puede guardar ese mensaje y hasta diez mensajes aptos anteriores en el mismo canal o hilo, incluso sin una respuesta del bot. El contexto puede ser anterior a la activación. El modo de mensajes circundantes puede incluir a otros miembros, bots y webhooks cuyos participantes no iniciaron una grabación.

Almacenamos texto normalizado de mensajes y embeds, marcas de tiempo, límites ordenados de extractos, etiquetas de hablantes, relaciones de respuesta aptas y metadatos de tipo/cantidad de archivos adjuntos. No guardamos bytes de archivos adjuntos, nombres de archivo, URLs de archivos adjuntos, OCR ni descripciones generadas de archivos multimedia mediante esta función. El texto de los embeds incluye títulos, descripciones, campos, nombres de autor y pies de página, con el mismo reemplazo de identidad que el texto de los mensajes. Los identificadores de origen restringidos admiten la propiedad, la deduplicación, las exclusiones de privacidad y las ediciones/eliminaciones observadas.

Antes de almacenar los cuerpos, las identidades estructuradas de Discord y los nombres o apodos conocidos exactos y únicos se convierten en marcadores de posición legibles como `[SELF]` y `[PARTICIPANT_1]`. Se omiten los nombres compartidos ambiguos; las palabras comunes usadas como nombres pueden reemplazarse incluso cuando signifiquen otra cosa. Los emojis personalizados pierden sus IDs numéricos y los enlaces a mensajes de Discord se convierten en un marcador genérico. El texto libre y las URLs externas comunes aún pueden identificar a personas. El reemplazo es según el mejor esfuerzo y no hace que las grabaciones sean anónimas.

El operador del bot almacena estos registros y puede tener acceso a la infraestructura. Los controles de Discord permiten únicamente al propietario en el servidor actual exportarlos o eliminarlos, sin anulación por parte de los administradores. La grabación no realiza llamadas automáticas al proveedor de IA ni inicia ningún flujo de entrenamiento.

## 3) Qué leemos sin guardar

TomoriBot lee temporalmente mensajes recientes, medios relevantes, detalles del servidor y canal, e información de presencia disponible para responder. El procesamiento habitual de respuestas no archiva por sí mismo el historial de chat. Las grabaciones opcionales, los resúmenes de memoria a corto plazo y los archivos guardados deliberadamente se tratan en la Sección 2.

## 4) Quién recibe tus datos

- **Proveedores de IA:** el proveedor seleccionado recibe el prompt, contexto relevante de conversación, información de la persona y medios necesarios para texto, imágenes, video, voz o búsqueda de documentos. Antes de que una persona mencione a alguien, el modelo del servidor también recibe el nombre de ese miembro, su actividad actual y sus recuerdos personales recientes, a menos que su nivel de privacidad los oculte. Las solicitudes por suscripción usan OpenRouter y los proveedores del modelo seleccionado. Consultamos los gastos con OpenRouter para aplicar tu asignación.
- **Patreon:** la vinculación nos autoriza a verificar tu membresía. Patreon proporciona actualizaciones de cuenta y membresía; Patreon y sus proveedores de pago gestionan pagos y datos de pago.
- **Proveedores de búsqueda:** al usar búsqueda web, reciben las consultas y el contexto relevante.
- **Matrix:** al configurar un puente, los mensajes se comparten entre el canal de Discord y la sala de Matrix vinculados.
- **Proveedores de alojamiento y almacenamiento:** procesan y guardan los datos necesarios para ejecutar TomoriBot.

Estos servicios pueden procesar datos fuera de tu país y tienen sus propias políticas de privacidad y conservación. No vendemos datos personales; los compartimos para ofrecer las funciones que usas o cuando lo exige la ley.

## 5) Cuánto tiempo los conservamos

| Datos | Conservación |
|---|---|
| Extractos de grabaciones de conversaciones | 90 días después del mensaje que inició el extracto. La cuota lógica de 100 MiB por propietario en todos los servidores puede expulsar antes los extractos completos más antiguos. |
| Claves de API de proveedores y servicios opcionales proporcionadas por el usuario, incluidas las de rotación | 90 días sin intentos de solicitudes autenticadas |
| Resúmenes de memoria a corto plazo | 90 días después de la última actividad, de forma predeterminada |
| Registros de errores | 90 días |
| Registros de rendimiento e identificadores de mensajes del bot | 30 días |
| Registros de Natural Nudges | 30 días; el objetivo privado de la persona hasta 90 días |
| Registros de actualización de membresía de Patreon | 30 días de forma predeterminada |
| Registros de inicio de sesión de Patreon completados o vencidos | Pueden eliminarse después de una hora de forma predeterminada |
| Uso detallado de suscripción | 90 días; los registros del período actual quedan hasta que termine si es posterior |
| Copias de recuperación de la base de datos | Siete días |
| Copias automáticas al iniciar | Hasta cinco copias; las antiguas se eliminan al crear nuevas |
| Vínculos de membresía, estado de acceso, patrocinios y claves administradas | Mientras exista el vínculo; pide la desvinculación o eliminación a soporte |
| Identificadores de membresía y totales de asignación/gastos tras desvincular | 90 días desde el último de estos eventos: desvinculación, fin del período pagado y eliminación completada de la clave del proveedor |
| Otras configuraciones, memorias, credenciales y archivos guardados | Hasta eliminarlos con los controles de la Sección 6 |

Las respuestas de error del proveedor cuentan como actividad de la clave. Las claves nunca usadas se cuentan desde su registro o reemplazo; las claves ya guardadas al introducir el seguimiento reciben 90 días completos de gracia. Vuelve a registrar una clave eliminada en `/providers` o `/personal providers` para restablecer el servicio. Eliminarla de la base de datos no la revoca en el proveedor ni borra las copias de seguridad conservadas.

Los registros vencidos se eliminan durante la limpieza programada. Podemos conservar registros contables relevantes por más tiempo para una disputa específica sin resolver u obligación legal y eliminarlos cuando termine esa necesidad. Los totales de gastos pueden permanecer después de eliminar el uso detallado. Los datos eliminados pueden quedar en copias conservadas: las de recuperación de la base de datos vencen después de siete días y las de inicio permanecen hasta reemplazarse. Las copias separadas para recuperación o migración se eliminan al terminar ese trabajo.

Quitar el bot conserva los datos del servidor para volver a invitarlo; ejecuta `/nuke` antes si quieres eliminarlos. Cancelar los cobros no elimina los registros de membresía.

## 6) Consultar, exportar o eliminar tus datos

| Qué quieres hacer | Dónde hacerlo |
|---|---|
| Controlar la visibilidad de mensajes y el uso de memoria personal | `/personal config` |
| Evitar que las personas te mencionen para iniciar una conversación | `/personal config` > `Privacidad` > `Menciones de personas` |
| Consultar o quitar memorias personales | `/personal memories` |
| Consultar o quitar memorias y documentos del servidor | `/memories` |
| Exportar o eliminar las grabaciones de tu servidor actual | `/record data`; Markdown o JSON con versión, adjuntos de interacción privados, eliminación confirmada por rango o de todos los registros |
| Detener la recolección de nuevos extractos sin eliminar los guardados | `/record stop` |
| Exportar configuración o memorias personales | `/export personal config`, `/export personal memories` |
| Exportar configuración o memorias del servidor | `/export config`, `/export memories` |
| Restablecer la configuración personal | `/reset personal config` |
| Borrar los datos personales descritos abajo en todos los servidores | `/personal nuke` |
| Borrar los datos de un servidor (solo administradores) | `/nuke` |

`/personal nuke` elimina tu configuración personal, memorias, credenciales y configuraciones guardadas de proveedores, contadores de uso y recordatorios que creaste o que se configuraron para ti. Eliminar tus comentarios también puede afectar el comportamiento de una persona para otros miembros.

Tus memorias y documentos del servidor permanecen, sin la asociación de autoría; pide a un administrador que los elimine con `/memories`. Si una memoria o documento compartido contiene datos personales sobre ti y no consigues que lo quiten, contáctanos directamente mediante la Sección 9. No necesitas permiso de un administrador para pedir revisión y eliminación.

La configuración de privacidad limita la visibilidad de mensajes y personalización; no borra memorias existentes. Las elecciones para excluirte de la recopilación permanecen tras la eliminación para que esta no se reactive silenciosamente. Tu elección de Menciones de personas es un ajuste de personalización, por lo que `/personal nuke` lo borra; desactiva Menciones de personas nuevamente después si aún deseas tenerlas desactivadas.

Las exportaciones de grabaciones siguen disponibles después de perder el acceso al canal de origen, sujetas a las exclusiones de privacidad actuales y a la retención. Los rangos de fechas seleccionan extractos por la hora de activación a la medianoche UTC, con el inicio incluido y el final excluido. Las ediciones observadas vuelven a aplicar el reemplazo de identidad; las eliminaciones individuales y masivas observadas en el origen quitan las copias almacenadas. Las exclusiones de privacidad posteriores purgan los datos almacenados afectados. No podemos garantizar la recepción de eventos sin conexión o tras cambios de acceso. La eliminación en vivo no revoca exportaciones descargadas ni reescribe copias de seguridad, las cuales siguen los ciclos de vida independientes en la Sección 5. Eliminar grabaciones deja habilitada la recolección a menos que también la detengas.

Para suscripciones, usa el panel de suscripción para consultar tu asignación y patrocinios o dejar de patrocinar un servidor. Cancela la renovación en Patreon; detener un patrocinio o eliminar datos del bot no detiene los cobros.

Contáctanos mediante la Sección 9 para acceder, desvincular o borrar registros de suscripción; las exportaciones comunes y `/personal nuke` no los incluyen. La desvinculación elimina el vínculo de cuenta, acceso, patrocinios y uso local detallado, y solicita eliminar la clave administrada del proveedor. Pueden quedar registros contables limitados como se describe en la Sección 5.

## 7) Cómo protegemos tus datos

Las credenciales de acceso guardadas están cifradas. Las conexiones a la base de datos están cifradas y verifican la identidad del servidor. El acceso se limita al entorno de ejecución del bot y operadores con acceso a la infraestructura.

Ningún sistema es completamente seguro. Evita proporcionar información altamente sensible o datos que requieran tratamiento especial.

## 8) Datos de menores

TomoriBot no se dirige a personas por debajo de la edad mínima de Discord en su país, que es de al menos 13 años. No recopilamos conscientemente datos de personas por debajo de esa edad. Contáctanos si crees que tenemos esos datos y los eliminaremos. Algunos proveedores y funciones de suscripción tienen requisitos de edad mayores, como explican los Términos de servicio.

## 9) Contacto

Para dudas de privacidad o solicitudes que los comandos no resuelven, escribe a `redacted@example.invalid` o contáctanos en el [servidor oficial de soporte de TomoriBot en Discord](https://discord.gg/bjCfHm9QsB). Usa correo o mensaje directo para datos personales o asuntos de seguridad, en lugar de una issue pública de GitHub.

## 10) Cambios

Anunciamos cambios importantes mediante el Discord de soporte o el repositorio del proyecto y actualizamos la fecha al inicio de esta política.

## 11) Usuarios internacionales y GDPR

Si estás en el EEE, Reino Unido o Suiza, la ley de protección de datos aplicable te da derechos de acceder, corregir, borrar, restringir y recibir una copia portátil de tus datos, y de oponerte al procesamiento. Usa los controles anteriores o contáctanos.

Procesamos datos para cumplir nuestro acuerdo contigo, incluida la prestación de funciones solicitadas y beneficios pagados. Nos basamos en intereses legítimos para proporcionar conversaciones grupales configuradas por el servidor, proteger el servicio, evitar abuso y asignaciones duplicadas, y mantener la confiabilidad, considerando los derechos y elecciones de privacidad de los miembros. Que un administrador active una función no significa que todos los miembros hayan consentido. Puedes usar los controles de privacidad anteriores o contactarnos para oponerte al procesamiento.
