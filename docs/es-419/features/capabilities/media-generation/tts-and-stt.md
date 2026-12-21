---
title: "Voz: TTS y STT"
sidebar:
  order: 3
---

TomoriBot puede conversar contigo en un canal de voz del servidor, enviar mensajes de voz y transcribir archivos adjuntos de audio. El texto a voz (TTS) le da voz a la persona. La conversión de voz a texto (STT) transcribe lo que dices para que la persona pueda responder.

## Hablar en un canal de voz
<!-- anchor: talk-in-a-voice-channel -->

Si la persona empieza a repetirse o a responder de forma extraña, cualquiera en la llamada puede usar `/voice refresh`. La persona olvida la conversación anterior, incluido su saludo, y espera que hables o escribas de nuevo. También borra la memoria a corto plazo del canal de voz, incluidos los intercambios que otros chats de texto podrían recordar. El comando publica una confirmación donde lo ejecutas. La lista negra del servidor bloquea `/voice refresh` y `/voice leave`, incluso para los moderadores.

### Conversar a solas con Gemini Live

Entra a un canal de voz sin otras personas y elige `Live (Gemini, una persona)` en `/voice join`. Gemini escucha tu micrófono y responde como la persona principal. El bot necesita `Mensajes y chat de voz` y permisos para ver el canal, conectarse, hablar y enviar mensajes. Espera el aviso de escucha antes de hablar. Puedes interrumpir la respuesta o escribir con `/voice say`.

Activa Google como proveedor personal de texto para usar tu clave de Gemini Developer API. Puedes usar una clave de Google del servidor si el servidor y tus ajustes personales permiten que cubra el costo. El proyecto que paga necesita acceso a Gemini Live 1. Para elegir un preajuste, abre `/config` > `Persona` > `Voz` > `Voz de Live` y selecciona `Elegir voz de Live`. Deja el nombre vacío para usar la voz predeterminada de Google.

Los diálogos de ejemplo de la persona guían cada respuesta de Live, tanto si hablas como si escribes. Gemini incluye los ejemplos en el costo de cada turno. Pon tus ejemplos favoritos al principio de la lista para que entren en el límite de 8,000 caracteres. Si los editas durante una llamada, usa `/voice refresh` para cargar los cambios y borrar la conversación.

Live también usa las memorias de la persona en el servidor y tus memorias personales permitidas. Estas cuentan para el costo de cada turno. Las que se guardan durante una llamada se cargan al usar `/voice refresh` o en la siguiente llamada.

Con las herramientas activadas, pídele a Gemini que busque en la web, lea una URL, programe un recordatorio, lea mensajes recientes de un canal de Discord, publique en un canal o cuelgue. Se aplican los ajustes de herramientas del servidor y los permisos de Discord. El `Modo de herramientas deliberado` reconoce la palabra de activación de la herramienta al decirla o escribirla con `/voice say`. Si Gemini lee un canal privado, borra la conversación con `/voice refresh` antes de pedirle que publique en otro lugar.

Live conserva el historial mientras la conexión sigue abierta. Si activas `Transcripciones de voz`, el chat del canal muestra lo que dijiste y la parte de cada respuesta que alcanzaste a escuchar. TomoriBot puede guardar memorias a largo plazo si el modelo de texto para voz y Live se pagan del mismo modo. Por ejemplo, puedes usar tus propias claves para ambos. Usa `/voice leave` para terminar. La llamada también termina si sales, entra otra persona o se mueve el bot.

Para obtener un informe de tiempos, concede `Adjuntar archivos` al bot e inicia con `/voice join mode:Live diagnostics:True`. Al terminar, busca `voice-latency.md` en el chat del canal. El informe muestra la espera desde el último paquete del micrófono, el primer audio de Gemini, el primer paquete enviado a Discord, el búfer, las interrupciones y los tokens informados por Gemini. Mide la primera palabra audible desde un cliente que escuche la llamada.

### Configurar el servidor

Las llamadas en modo predeterminado o mínimo usan modelos separados para transcripción, respuesta y voz.

1. Agrega las credenciales o puntos de conexión en `/providers`. En `/config` > `Modelos` > `Cambiar modelos`, selecciona un modelo de respuesta, uno de `Voz a texto` que entienda tu idioma y un modelo compatible de `TTS (Diseño de voz)` o `TTS (Clon de voz)`. Puedes combinar servicios locales y alojados.
2. En `/config` > `Persona` > `Voz`, selecciona la persona principal y guarda una descripción, muestra de referencia o voz con nombre compatible con su modelo. La persona usa su configuración normal de respuesta y sus excepciones.
3. En `/config` > `Plugins` > `Herramientas disponibles`, activa `Mensajes y chat de voz`. Este ajuste permite tanto los mensajes de voz como las llamadas.
4. Concede al bot `Ver canal`, `Conectar`, `Hablar` y `Enviar mensajes` en el canal de voz. Para transcripciones escritas, concede también `Administrar webhooks`.

Puedes agregar proveedores personales compatibles en `/personal providers` y seleccionar modelos en `/personal config` > `Modelos`. TomoriBot comprueba los modelos y claves de cada participante. Si el servidor exige claves personales, configura los modelos necesarios antes de entrar. Si permite claves del servidor, las fallas personales pueden recurrir a ellas según tus ajustes.

### Iniciar, mover o terminar una llamada

Elige `Predeterminado (más lento, pero permite buscar en la web y más)` o `Mínimo (más rápido, sin herramientas)` en `/voice join`. Con `channel` puedes enviar a TomoriBot a un canal de voz aunque no estés en la llamada. Si omites `channel`, quédate en tu canal de voz hasta que termine la preparación. Si no hay nadie que pueda escucharla, TomoriBot omite el saludo inicial. Aun así, comprueba los modelos de respuesta, transcripción y voz. Preparar modelos alojados puede consumir cuota o créditos del proveedor. La respuesta privada indica lo que falta, cuándo está lista la llamada y si se activaron las transcripciones, el modo mínimo o el diagnóstico de latencia.

Si invitas a TomoriBot con privacidad `Mínima`, su saludo inicial puede mencionar una actividad de Discord que compartas, como tu canción actual de Spotify. La comprueba una vez al iniciar.

Cuando estés a solas con TomoriBot, háblale sin usar una palabra de activación. Puede empezar a responder en una pausa breve. Si necesitas más tiempo, di «hold on» o «ちょっと待って».

En grupo, di el nombre de la persona al principio o al final de tu pregunta. Prueba «Mirri, ¿qué opinas?» o «ミリちゃん、どう思う？». Puedes seguir hablando sin repetir su nombre durante unos seis segundos después de su respuesta, u ocho si te hizo una pregunta. Vuelve a decir su nombre si no te responde o quieres que use una herramienta. Puede tener en cuenta lo que se dice en el grupo aunque ella no intervenga. Las personas con el micrófono silenciado cuentan para el grupo. Si tienen el audio desactivado con la opción de ensordecerse, se excluyen.

En los modos Predeterminado y Mínimo, la persona puede sacar un tema durante una pausa. Cualquiera puede responderle de inmediato sin decir su nombre. Espera más tiempo en grupo y conforme avanza la llamada. Después de un intercambio animado, puede intervenir antes y retomar el tema. Si nadie le contesta, espera a que alguien hable para volver a intentarlo. Di «be quiet» si quieres que deje de intervenir hasta que le hables de nuevo.

Usa `nudges:false` en `/voice join` para desactivar las intervenciones espontáneas en la llamada. Al mover la llamada se conserva este ajuste salvo que lo cambies. Los saludos y los recordatorios siguen funcionando. La [`Locuacidad`](/features/chatting-personality/natural-nudges/) de la persona afecta cuánto espera y con qué frecuencia interviene. Elige `En silencio` para desactivar las intervenciones por voz. Estas pueden consumir créditos de texto y voz de la última persona que habló, si sus ajustes lo permiten, o de otra persona que esté escuchando. Aparecen en el chat del canal de voz cuando `Transcripciones de voz` está activado.

También puedes escribir con `/voice say` desde la llamada. El mensaje se dirige al bot que seleccionaste. Mientras está ocupado, queda en espera la solicitud válida más reciente. Se aplican las reglas del canal y los bloqueos del servidor.

Para invitar a dos cuentas de TomoriBot, ejecuta `/voice join` en cada una y selecciona la otra en `whitelist_bot`. Elige el modo Predeterminado o Mínimo. Ponles nombres distintos para dirigirte a una a la vez. Cada una puede responderle a la otra hasta cuatro veces antes de esperar tu intervención. Pueden reaccionar brevemente mientras la otra habla. Di «guys, stop» o «二人とも待って» para pausar el intercambio. Llama a una por su nombre para hacerle una pregunta o di «go on» para que sigan. Los bots deciden por su cuenta, así que a veces pueden hablar al mismo tiempo o pasar por alto una indicación.

La persona saluda a quien se une. Si alguien se va mientras hay una conversación, la persona se entera en el siguiente turno. En una llamada tranquila, puede reaccionar con quienes sigan presentes. Puedes interrumpirla como de costumbre.

Si alguien tiene privacidad `Completa`, TomoriBot rechaza la llamada o sale si esa persona entra después. Las personas con privacidad `Parcial` pueden participar. Sal del canal antes de cambiar tu privacidad en `/personal config`.

`Transcripciones de voz`, en `/config` > `Comportamiento` > `Comportamiento de avisos`, está desactivado por defecto. Al desactivarlo se detienen las nuevas transcripciones y respuestas escritas. Si la llamada empezó con el ajuste desactivado, inicia otra o muévela a otro canal después de activarlo. La persona responde usando la conversación reciente, con seis turnos de participantes por defecto. Los administradores pueden cambiar ese número en `/config` > `Modelos` > `Parámetros y voces TTS`.

Mientras puedas escuchar la llamada, menciona a la persona principal, respóndele o usa sus palabras de activación en cualquier canal de texto o hilo del servidor. Responderá en voz alta y podrá ver imágenes, videos y GIF de tu mensaje y del mensaje respondido si su modelo los admite. Conoce el canal de origen. En modo predeterminado también puede usar mensajes recientes de ese canal si todos los participantes pueden leerlos. Con `Transcripciones de voz` activado, su respuesta aparece en el chat del canal de voz salvo que use historial restringido. Si no puede reproducirse, responde en el canal original. Otros usuarios pueden seguir conversando con ella por texto; puede decir que está en una llamada sin nombrar canales privados ni participantes.

Si no estás en ningún canal de voz del servidor, puedes pedirle a la persona principal que transmita un mensaje a su llamada. Por ejemplo: «Mirri, diles a quienes están en tu llamada que la cena está lista». La persona recibe tu solicitud y tu nombre visible en Discord, junto con el nombre del canal de origen si es público. Usa la conversación de la llamada para elegir qué decir. Funciona en los modos Predeterminado y Mínimo con `Mensajería entre canales` activada y con respuestas de voz que el servidor pueda pagar. Necesitas permiso para unirte y hablar en el canal. Si está ocupado, espera una pausa. Su respuesta escrita indica si terminó de hablar.

Si el servidor permite búsqueda web y el modelo admite herramientas, pídele que busque información o lea páginas. Puede decir una frase de espera y agregar enlaces y citas a la respuesta escrita. Los avisos van al chat de voz si muestra transcripciones; de lo contrario, pueden ir al canal de registros según la privacidad del canal.

Con `Mensajería entre canales` activada, prueba «Mirri, acabo de publicar una foto de un gato en general». Puede pedirte un momento antes de consultar el canal. Puede leer hasta 10 mensajes recientes y ver imágenes o videos compatibles. Si no nombras el canal, puede usar tu última publicación que Discord conserve en caché. Si varios nombres se parecen, preguntará cuál es. Solo lee un canal privado si todos en la llamada pueden leerlo y no guarda la respuesta en las transcripciones ni en la memoria de la llamada. Reabre los hilos privados archivados antes de consultarlos. También puedes decir «Mirri, saluda a todos en general». Puede enviar un mensaje a un canal público o hilo público activo donde ambos puedan escribir, incluso con transcripciones desactivadas. Para un canal como ┣-️💬general, di «general».

Pide un [recordatorio o tarea](/features/capabilities/scheduled-tasks/) durante la llamada. Lo dirá en voz alta si sigue activa y puedes escucharlo. Si no respondes, comprobará de nuevo después de 10 segundos; habla o usa `/voice say` para detener los seguimientos. Si sales antes de responder, enviará el recordatorio al chat del canal de voz original.

TomoriBot puede guardar respuestas escuchadas en la memoria a corto plazo del canal de voz aunque `Transcripciones de voz` esté desactivado. Al terminar la llamada puede guardar [memorias a largo plazo](/features/knowledge/memory/long-term-memory/) si el servidor lo permite. La confirmación va al canal de registros si existe y la privacidad de los canales lo permite.

Usa `/voice leave` para terminar. Para mover la llamada, elige `channel` y `mode` en `/voice join`. Si las herramientas de voz están activadas, también puedes pedirle a la persona que cuelgue. Los participantes actuales pueden usar estos controles, al igual que moderadores con `Mover miembros` en el canal actual o `Administrar servidor`. Un traslado válido conserva la conversación reciente; se aplican las mismas comprobaciones si un moderador mueve el bot desde Discord. Desconectar el bot termina la llamada. Las transcripciones anteriores permanecen en su canal. Una llamada nueva comienza sin historial. Si falla un traslado por comando, TomoriBot intenta regresar al canal original y comunica el resultado en privado.

El modo predeterminado permite herramientas habilitadas si el modelo las admite. El modo mínimo omite herramientas y búsquedas en documentos del servidor. Ambos usan la conversación reciente y omiten perfiles de Discord, recordatorios pendientes y memoria a corto plazo guardada. Al hablar o activar una respuesta desde texto, solo se usan tus memorias personales permitidas. Los diálogos de ejemplo orientan el saludo y las frases preparadas, pero no las respuestas posteriores. Las llamadas omiten recompensas y castigos guardados. El saludo y las respuestas solicitan desactivar el pensamiento; los modelos que lo requieren usan su nivel mínimo. El chat escrito conserva tu nivel configurado.

Usa `stay:true` al unirte en modo predeterminado o mínimo para mantener a TomoriBot conectada cuando todos salgan. Al mover la llamada se conserva este ajuste salvo que indiques otro valor de `stay`. Con el valor predeterminado `stay:false`, sale después de cinco minutos si solo quedan bots; las personas silenciadas o sin hablar cuentan como participantes. Con cualquiera de los dos valores, TomoriBot puede retomar la conversación después de un corte de red si Discord aún muestra al bot en el mismo canal. Revisa de nuevo la privacidad de todos antes de escuchar.

Con `/voice join diagnostics:true` y el permiso `Adjuntar archivos`, el bot publica un informe Markdown de hasta 100 turnos recientes cuando sale o se mueve. Incluye modelos, rendimiento y modo mínimo, pero omite texto y nombres. El informe mide cuánto tardó el bot en enviar el primer paquete de respuesta, tanto desde el último paquete del micrófono como desde el último antes de los paquetes de silencio que Discord envía al final. Mide la primera palabra audible desde un cliente de Discord conectado a la llamada. El diagnóstico se desactiva en cada llamada nueva y se conserva al moverla salvo que elijas otro valor.

### Resolver problemas de llamada

- Si faltan ajustes, sigue el aviso privado. Comprueba que haya espacio y que ni tú ni el bot tengan silencio impuesto por el servidor.
- Si falla o expira la preparación, revisa el modelo, la clave, la cuota y los requisitos de muestra y transcripción. Inicia los servicios locales y espera a que estén listos. Un fallo de preparación deja activa una llamada que funcionaba.
- Si puedes escribir pero no hablar, usa `/voice say` y comprueba el micrófono, la privacidad y el idioma admitido por STT. Un punto de conexión compatible con OpenAI puede usar una indicación de idioma, según el motor.
- Las voces compatibles con streaming pueden empezar antes de terminar la síntesis de una frase. Las demás esperan a que termine; las indicaciones de entonación dependen del modelo y modo.

Para un bot local, consulta la [solución de problemas de voz en Docker](/self-hosting/docker-compose/#voice-troubleshooting). Si usas el bot alojado con tus servicios, registra puntos de conexión accesibles por HTTPS público. Consulta los [perfiles de acceso remoto](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Texto a voz
<!-- anchor: text-to-speech -->

Pídele a una persona que envíe un mensaje de voz o usa `/generate voice-message`. Activa `Mensajes y chat de voz` en `/config` > `Plugins` > `Herramientas disponibles` y configura la voz en `/config` > `Persona` > `Voz`. Una persona envía como máximo un mensaje de voz por respuesta. El diseño de voz crea una voz a partir de una descripción, como «una voz cálida que habla en tono suave». La clonación de voz imita la voz de una grabación de referencia.

Las personas sincronizadas que incluyen una voz de preajuste pueden hablar en cuanto selecciones un modelo TTS compatible. Si asignas una referencia personalizada, puedes volver a elegir la referencia del preajuste en la lista de voces.

### Voces de Google y OpenRouter

Agregar Google selecciona Gemini Flash TTS para `TTS (Diseño de voz)`. Agregar OpenRouter selecciona el modelo de pago Fish S2.1 Pro para `TTS (Clon de voz)`, y completa `TTS (Diseño de voz)` con Seed Audio 1.0 únicamente cuando esa ranura está vacía. OpenRouter nunca reemplaza un diseño de Gemini o Vertex que ya hayas elegido, por lo que ambos proveedores pueden permanecer activos al mismo tiempo. Si agregaste OpenRouter antes de que Seed estuviera disponible, tu ranura de Diseño permanecerá vacía hasta que elijas Seed. Agregar la clave de OpenRouter de nuevo también llenará una ranura de Diseño vacía con Seed, incluida una que hayas limpiado a propósito. Flash-Lite y Fish gratuito requieren una selección de modelo explícita; la disponibilidad y las cuotas de los proveedores siguen aplicando. Usa `/config` > Modelos > Cambiar modelos para cambiar o limpiar cualquiera de las dos ranuras.
Las selecciones personales y sus controles para activarlas o desactivarlas están en `/personal config` > Modelos > Cambiar modelos. Desactivar un modo personal permite que ese modo use la selección del servidor mientras el otro sigue activo.

Usa una clave de API para el proveedor en el mismo ámbito que la selección. Una suscripción de chat por sí sola no otorga acceso a la API. El [nivel gratuito de la API](https://ai.google.dev/gemini-api/docs/pricing) de Gemini tiene cuotas de proyecto y requisitos de elegibilidad; verifica el acceso en AI Studio. Fish gratuito es un código de modelo independiente, `fish-audio/s2.1-pro-free:free`, y debe seleccionarse explícitamente. Una falla en un modelo personal gratuito aún puede recurrir a la selección de pago del servidor cuando Respaldo al modelo del servidor está activado.

En `/config` > Persona > Voz, elige `Describir voz` para guardar una descripción de hasta 1,000 caracteres. Puedes redactarla antes de elegir un modelo. Para usar Fish o un modelo de clonación local, agrega una referencia en `/config` > Modelos > Parámetros y voces TTS y asígnala en la página Voz de la persona. Ambas entradas permanecen guardadas cuando cambias de proveedor.

Cada tipo de voz necesita un modelo compatible. Cuando ambos están disponibles, TomoriBot intenta usar
primero la grabación de referencia de forma predeterminada. Si prefieres la descripción, abre
`/config` > `Persona` > `Voz` > `Priorizar fuente de voz` y elige `Diseño de voz`.

Si TomoriBot no puede leer la grabación o falla el proveedor de clonación, puede hacer un solo intento
con la descripción guardada. Los proveedores pueden cobrarte por ambos intentos. Si eliges una fuente
o un modelo de forma explícita, TomoriBot no cambia de fuente.

Ejecuta `/generate voice-message` para ingresar un guion corto, o pídele a la persona que envíe un mensaje de voz. El comando también acepta una descripción única o la carga de una referencia.

El parámetro opcional `model` elige un modelo de voz compatible o un punto de conexión del servidor para este mensaje.
Las entradas personales muestran `(vía proveedor personal)`. Mantiene tus valores predeterminados guardados, y una selección
explícita de modelo no recurre a otro modelo si la generación falla. Déjalo en blanco para el enrutamiento normal.

Las descripciones guardadas reutilizan una identidad de voz de Gemini; las ediciones la retiran. Las descripciones de una sola vez crean una identidad temporal que el bot elimina después de la generación. Si la limpieza falla, se vuelve a intentar cuando se vuelvan a usar esas credenciales; los administradores podrían necesitar eliminar voces en la consola del proveedor después de una falla o un tiempo de espera ambiguo.
Las tarjetas de persona exportadas en PNG y JSON incluyen la descripción de la voz y la prioridad. Quedan fuera las grabaciones de referencia, sus asignaciones y las identidades de voz remotas. Google almacena la identidad diseñada en el proyecto de la API. La clonación con audio de referencia de Gemini está postergada hasta que el bot pueda recopilar grabaciones de consentimiento.

Seed Audio funciona de manera diferente a Gemini. Construye la voz a partir de la descripción cada vez que habla, por lo que la misma descripción puede sonar un poco diferente de un mensaje a otro. Si necesitas una voz que se mantenga constante, usa Gemini o una muestra de referencia. Seed funciona mejor en inglés y chino y produce un máximo de dos minutos de audio por mensaje, por lo que sus guiones se limitan a 1,100 caracteres. La descripción, cualquier indicación de entonación y el guion también comparten un total de 2,048 caracteres, por lo que una descripción larga deja menos espacio para el guion. Un guion que no quepa se rechazará antes de enviar nada, y el bot te pedirá que lo acortes.
OpenRouter cobra por segundo de audio en Seed Audio, por byte UTF-8 en Fish y por tokens de entrada y salida en Qwen Next. Para cambiar a Gemini o limpiar la ranura, usa `/config` > Modelos > Cambiar modelos.

Las fallas de voz personales siguen la configuración de Respaldo al modelo del servidor y los permisos del servidor. Un respaldo exitoso aparece en el comprobante del comando. Los proveedores pueden facturar trabajos fallidos o cancelados; los límites de guion y de audio no establecen un límite de gasto.

### ElevenLabs

ElevenLabs ofrece voces en la nube y transcripción. Agrega su clave en `/providers` y asigna una voz a cada persona. La clave selecciona `eleven_v4` para Clon de voz. Puedes cambiar a `eleven_v4_turbo` (más rápido y con la mitad de créditos por carácter), `eleven_v3` o `eleven_multilingual_v2` (para voces ajustadas antes de v3). Los modelos v3 y v4 interpretan indicaciones entre corchetes como `[whispers]`; `eleven_multilingual_v2` las elimina antes de hablar.

También puedes agregar una clave en `/personal providers` y elegir modelos de ElevenLabs en `/personal config`. Si una voz de persona pertenece a otra cuenta, se usa la clave del servidor cuando el respaldo está activado. Al cambiar a otro modelo de clonación, las personas aún pueden usar su voz de ElevenLabs si los modelos seleccionados no pueden usar su muestra o descripción. Elimina la clave de ElevenLabs en `/providers` para detener esas solicitudes en la cuenta del servidor.

ElevenLabs también puede hablar con la muestra guardada de una persona. Asigna la muestra desde la biblioteca de voces y selecciona ElevenLabs para Clon de voz. La primera solicitud crea una voz en la cuenta de la clave utilizada. Esto requiere Instant Voice Cloning y un espacio de voz libre. Las personas que comparten una muestra reutilizan el mismo clon en esa cuenta. El propietario de la cuenta puede descargar el clip desde ElevenLabs.

Para importar un clon de voz instantáneo existente, selecciona un modelo de ElevenLabs para Clon de voz en `/config` > `Modelos` > `Cambiar modelos`. Abre `Parámetros y voces TTS` y selecciona `Importar de ElevenLabs`. La cuenta de ElevenLabs del espacio de trabajo debe ser propietaria del clon. La importación une sus clips cargados en una muestra de la biblioteca. Asigna esa muestra a una persona para usarla con otro modelo de clonación.

El plan gratuito admite voces predefinidas y tiene límites de uso. Una selección explícita de modelo para un mensaje no recurre a otro modelo si falla. Las fallas de modelos personales pueden recurrir al modelo del servidor si el respaldo está activado.

Un servidor de voz compatible con OpenAI puede ofrecer voces con nombre. Selecciona su punto de conexión en la ranura `Clon de voz` y escribe el nombre de la voz en `/config` > `Persona` > `Voz`.

Para ZONOS3-Mini, elige `openai-compatible-tts` en `/providers`. TomoriBot detecta el servidor al guardar la conexión y puedes dar cualquier nombre al modelo de voz. Elige una muestra de referencia en `/config` > `Persona` > `Voz`. TomoriBot registra el clip la primera vez y reutiliza la voz en solicitudes posteriores. Consulta la [guía de ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/). Las llamadas transmiten PCM y los mensajes de voz usan WAV. Si tu servidor admite controlar el estado de ánimo de la voz, escribe uno, como `calm` o `excited`, en el campo de interpretación.

[Irodori v5 Small](/self-hosting/local-endpoints/text-to-speech/irodoritts/) admite la clonación y el diseño de voces en japonés. Elige `Etiquetas Irodori v5` para que las indicaciones de interpretación queden fuera de las transcripciones.

### Motores locales de clonación de voz (con autoalojamiento)

En instancias autohospedadas, puedes ejecutar un servidor de clonación de voz local. Para ver la clonación de voz y el diseño de voz locales, consulta las [guías de texto a voz](/self-hosting/local-endpoints/text-to-speech/). Para motores que clonan a partir de una muestra de referencia, elige `+ Añadir muestra` en la lista de voces en `/config` > `Persona` > `Voz` para subir una y asignársela a esa persona en un solo paso, o gestiona toda la biblioteca en `/config` > `Modelos` > `Parámetros y voces TTS`. Se acepta cualquier formato de audio (convertido automáticamente a mono WAV); los clips de 10 a 20 segundos sin música de fondo funcionan mejor.

Cada motor tiene su propia guía de configuración:

- [Chatterbox-Turbo/Nano](/self-hosting/local-endpoints/text-to-speech/chatterbox/): clonación rápida de voz en inglés con etiquetas de emociones como `[laugh]`.
- [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/): multilingüe (10 idiomas) más un modo VoiceDesign en lenguaje natural.
- [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/): clonación multilingüe y diseño de voz en inglés o chino.
- [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/): motor especializado en japonés que lee emojis como señales emocionales.

Consulta la [tabla de comparación de texto a voz](/self-hosting/local-endpoints/text-to-speech/) para obtener orientación sobre el hardware y la lista completa de motores.

## Voz a texto
<!-- anchor: speech-to-text -->

Un modelo de transcripción convierte los archivos adjuntos de audio en texto que TomoriBot puede usar en la conversación. Elígelo por separado de TTS en `/config` > `Modelos` > `Cambiar modelos` seleccionando un proveedor y luego un modelo. Elige `- Ningún modelo` para detener la transcripción con la clave del servidor. Google, Vertex AI, OpenRouter y ElevenLabs ofrecen modelos de transcripción alojados, y agregar una de sus claves selecciona su modelo predeterminado cuando aún no hay nada que transcriba. OpenRouter enumera muchos modelos de transcripción; registra cualquiera de ellos por su ID de modelo en `/providers`. ElevenLabs ofrece `scribe_v3` (predeterminado) y el modelo anterior `scribe_v2`. Los puntos de conexión personalizados de transcripción solo están disponibles para el servidor.

Para Parakeet Shadow, registra la URL raíz del servidor en `/providers` con `parakeet-transcription`. Si usas un servidor de transcripción compatible con OpenAI, como WhisperX, puedes fijar el `Idioma sugerido` al registrar el modelo. Usa un código de dos letras como `ja` o `en`, o déjalo vacío para detectar el idioma automáticamente. Consulta las [guías de voz a texto](/self-hosting/local-endpoints/speech-to-text/) para ver las opciones locales.

También puedes elegir un modelo de transcripción personal en `/personal config`. Tus propios mensajes de voz usarán primero tu clave y recurrirán al modelo del servidor si el respaldo del servidor está activado. La transcripción alojada es facturada por el proveedor por cada mensaje de voz que transcribe.

En el chat de voz, ElevenLabs Scribe v3 y v2 y Google Gemini 3.5 Transcribe envían audio mientras hablas. Los puntos de conexión personalizados compatibles con OpenAI pueden transmitir si admiten transcripción manual en tiempo real. Los modelos alojados cobran la tarifa de tiempo real al dueño de la clave personal o del servidor. Vertex, OpenRouter y otros puntos de conexión personalizados transcriben cada segmento después de una pausa. Si falla el streaming, TomoriBot transcribe el segmento guardado por lotes.

Las transcripciones están desactivadas de forma predeterminada y el texto aún llega al contexto de la conversación. Habilita `Transcripciones de voz` en `/config` > `Comportamiento` > `Comportamiento de avisos` para publicarlas en el chat. Mientras están desactivadas, TomoriBot recuerda cada transcripción durante dos horas, por lo que un mensaje de voz que siga en el chat reciente después de ese tiempo, o después de un reinicio, se transcribe y se factura de nuevo.
