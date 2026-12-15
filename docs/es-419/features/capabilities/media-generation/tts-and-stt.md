---
title: "Voz: TTS y STT"
sidebar:
  order: 3
---

TomoriBot puede hablar y escuchar en Discord: enviar respuestas de voz con texto a voz (TTS) y transcribir mensajes de audio en contexto de conversación con voz a texto (STT).

Elige proveedores de voz en `/providers`, o usa `/personal providers` para tus propios modelos de voz de Google, OpenRouter o ElevenLabs. También puedes ejecutar modelos de voz locales en tu propio hardware.

## Texto a voz
<!-- anchor: text-to-speech -->

Una persona envía como máximo un mensaje de voz por respuesta.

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

El parámetro opcional `model` elige un modelo de voz compatible o un punto final del servidor para este mensaje.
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

### Motores locales de clonación de voz (con autoalojamiento)

En instancias autohospedadas, puedes ejecutar un servidor de clonación de voz local. Para ver la clonación de voz y el diseño de voz locales, consulta las [guías de texto a voz](/self-hosting/local-endpoints/text-to-speech/). La clonación local requiere una muestra de referencia. Elige **+ Añadir muestra** en la lista de voces en `/config` > `Persona` > `Voz` para subir una y asignársela a esa persona en un solo paso, o gestiona toda la biblioteca en `/config` > `Modelos` > `Parámetros y voces TTS`. Se acepta cualquier formato de audio (convertido automáticamente a mono WAV); los clips de 10 a 20 segundos sin música de fondo funcionan mejor.

Cada motor tiene su propia guía de configuración:

- [Chatterbox-Turbo/Nano](/es-419/self-hosting/local-endpoints/text-to-speech/chatterbox/): clonación rápida de voz en inglés con etiquetas de emociones como `[laugh]`.
- [Qwen3-TTS](/es-419/self-hosting/local-endpoints/text-to-speech/qwen3tts/): multilingüe (10 idiomas) más un modo VoiceDesign en lenguaje natural.
- [MOSS-TTS](/es-419/self-hosting/local-endpoints/text-to-speech/moss/): clonación multilingüe y diseño de voz en inglés o chino.
- [IrodoriTTS](/es-419/self-hosting/local-endpoints/text-to-speech/irodoritts/): motor especializado en japonés que lee emojis como señales emocionales.

Consulta la [tabla de comparación de texto a voz](/es-419/self-hosting/local-endpoints/text-to-speech/) para obtener orientación sobre el hardware y la lista completa de motores.

## Voz a texto
<!-- anchor: speech-to-text -->

Un modelo de transcripción convierte los archivos adjuntos de audio en texto que TomoriBot puede usar en la conversación. Elígelo por separado de TTS en `/config` > `Modelos` > `Cambiar modelos` seleccionando un proveedor y luego un modelo. Elige `- Ningún modelo` para detener la transcripción con la clave del servidor. Google, Vertex AI, OpenRouter y ElevenLabs ofrecen modelos de transcripción alojados, y agregar una de sus claves selecciona su modelo predeterminado cuando aún no hay nada que transcriba. OpenRouter enumera muchos modelos de transcripción; registra cualquiera de ellos por su ID de modelo en `/providers`. ElevenLabs ofrece `scribe_v3` (predeterminado) y el modelo anterior `scribe_v2`. Los puntos de conexión personalizados de transcripción solo están disponibles para el servidor. Para opciones locales, consulta las [guías de voz a texto](/self-hosting/local-endpoints/speech-to-text/).

También puedes elegir un modelo de transcripción personal en `/personal config`. Tus propios mensajes de voz usarán primero tu clave y recurrirán al modelo del servidor si el respaldo del servidor está activado. La transcripción alojada es facturada por el proveedor por cada mensaje de voz que transcribe.

Las transcripciones están desactivadas de forma predeterminada y el texto aún llega al contexto de la conversación. Habilita `Transcripciones de voz` en `/config` > `Comportamiento` > `Comportamiento de avisos` para publicarlas en el chat. Mientras están desactivadas, TomoriBot recuerda cada transcripción durante dos horas, por lo que un mensaje de voz que siga en el chat reciente después de ese tiempo, o después de un reinicio, se transcribe y se factura de nuevo.
