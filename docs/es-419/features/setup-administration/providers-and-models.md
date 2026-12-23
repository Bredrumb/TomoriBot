---
title: "Proveedores y modelos"
sidebar:
  order: 1
---

TomoriBot se conecta a proveedores de IA externos en lugar de alojar un modelo integrado. Puede conectar servicios alojados como Google Gemini, OpenRouter y NovelAI, o dirigirla a puntos de conexión autohospedados locales. Necesitas al menos un proveedor para empezar a chatear.

## Suscripción

En instalaciones alojadas de TomoriBot con la suscripción habilitada, usa `/subscribe` para vincular tu membresía de Patreon y consultar tu cuota restante. Un miembro con permiso de Administrar servidor puede elegir `Patrocinar este servidor` en su resumen o `+ Patrocinar el servidor actual` en `Servidores patrocinados`. `/providers` también permite gestionar el patrocinio.
Cada servidor tiene un patrocinador activo. `Servidor ya patrocinado` permanece deshabilitado hasta que se elimine dicho patrocinio. Puedes patrocinar varios servidores; estos compartirán tu cuota con tu uso personal.

## Claves de API
<!-- anchor: api-keys -->

Agrega una clave de proveedor durante la configuración inicial con `/setup`, o posteriormente desde `/providers` eligiendo `+ Add new Provider`. Las claves se cifran en reposo, por lo que nadie, incluidos los administradores del servidor, puede volver a leerlas.

`/setup` pregunta cómo deben llegar las respuestas a un modelo antes que nada, y la respuesta decide qué recopila:

| Modo | lo que recoge |
|---|---|
| Proveedor de IA (recomendado) | Un proveedor del catálogo más su clave API, validada y cifrada como borrador. |
| Punto de conexión personalizado | La conexión del punto de conexión y un modelo de texto, registrados dentro del asistente. Consulta [Puntos de conexión personalizados](#custom-endpoints). |
| Usuario BYOK (solo gremios) | Nada: el servidor no cuenta con ningún proveedor propio, por lo que los miembros deberán suministrar uno personal. |

No se escribe nada en la base de datos hasta que presiones `Finalizar configuración`. Un asistente abandonado o caducado deja intactas las filas de proveedores existentes del servidor. Para reemplazar una clave existente, usa `/providers`, porque `/setup` no se ejecutará en un servidor ya configurado.

Reemplazar la clave de un proveedor conserva sus configuraciones de muestreo guardadas, incluido el límite de tokens de salida.

Cada proveedor tiene sus propios pasos de generación de claves. En `/help`, elige `Configuración`, luego `Obtener una clave de API` y elige tu proveedor para ver un tutorial paso a paso, o usa estos puntos de partida:

| Proveedora | Notas | obtener una clave |
|---|---|---|
| Google Géminis | Nivel gratuito, ejecuta todas las funciones. Primera configuración recomendada. | [Estudio de IA](https://aistudio.google.com/apikey) |
| OpenRouter | Modelos de pago a través de una sola clave. | [Claves de OpenRouter](https://openrouter.ai/settings/keys) |
| NovelAI | Suscripción para narración, juegos de rol y generación de imágenes. | [NovelAI](https://novelai.net/) |
| búsqueda profunda | Modelos de razonamiento de pago por uso. | [Búsqueda profunda](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | Texto alojado, incrustaciones e imágenes. | [Construcción de NVIDIA](https://build.nvidia.com/) |
| antrópico | Modelos Claude a través del API (no Claude Code). | [Antrópico](https://console.anthropic.com/) |
| Z.ai | Familia GLM. 🟡 ToS restringe el uso a escenarios de codificación y agentes. | [Z.ai](https://z.ai/) |
| Vertex AI | Google Cloud a través de `gcloud` ADC (mejor para configuraciones de desarrollo o ejecutadas localmente). | vea abajo |
| Vertex AI Express | Google Cloud API-key BYOK (Vista previa, subconjunto Gemini). | [Modo exprés](https://console.cloud.google.com/expressmode) |
| Personalizado | Cualquier punto de conexión compatible con OpenAI (Ollama, vLLM, LiteLLM,…). | consulta [Puntos de conexión personalizados](#custom-endpoints) |

:::caution
Nunca compartas tu clave API con nadie más. Agrega o reemplaza el token de autenticación Bearer de un punto de conexión personalizado desde su acción `Editar punto de conexión` en `/providers`.
:::

El operador puede habilitar la eliminación automática de claves de API no utilizadas. Si una configuración guardada pierde su clave, usa **Editar** en `/providers` o `/personal providers` para agregarla de nuevo. Los ajustes de modelos guardados se conservan. Eliminar una clave almacenada no la revoca en el proveedor ni borra copias en las copias de seguridad.

Vertex AI se autentica con credenciales predeterminadas de aplicación (ADC) en lugar de un secreto almacenado. Para alojamiento local, ADC puede provenir de `gcloud`; Las implementaciones alojadas deben utilizar una identidad de carga de trabajo o una cuenta de servicio. Una clave AI Studio API por sí sola no autentica el Vertex AI completo. El proyecto de nube Google seleccionado debe tener habilitada la facturación y el Vertex AI API, y la identidad del host necesita acceso a Vertex. Quien aloja TomoriBot puede limitar Vertex AI a ciertos servidores y usuarios; a todos los demás se les pide elegir un proveedor diferente. La guía de configuración está disponible en Google Vertex AI en la página `API Keys` en `/help`.

La configuración de Google Gemini y Vertex AI valida las credenciales mediante el endpoint autenticado de listado de modelos, y Vertex AI Express valida las claves de API con `countTokens`, por lo que la configuración nunca genera texto.

### Opcional: clave de Brave Search

Brave Search es independiente de tu proveedor de IA. Agrega la clave de Brave en `/providers` para que TomoriBot pueda buscar en la web, o consulta [Búsqueda web](/features/capabilities/tools-and-extensions/web-search/) para conocer otras formas de configurar la búsqueda. 🟡 Brave incluye $5/mes de crédito gratuito, así que establece un límite de uso de $5 en el panel de Brave para evitar cargos inesperados.

## Elegir modelos

Usa `/providers` para administrar credenciales del servidor, catálogos de modelos y registros de puntos de conexión. Usa `/config` > `Modelos` > `Cambiar modelos` para establecer los valores predeterminados del servidor. Ambos comandos requieren permisos de administración del servidor.

Los miembros individuales administran sus propias credenciales y catálogos con `/personal providers` y luego seleccionan modelos personales en `/personal config`. La configuración personal los sigue en todos los servidores donde usan TomoriBot. Consulta [Personalización](/features/knowledge/personalization/#your-own-providers) para la configuración del usuario.

Las nuevas configuraciones de OpenRouter usan DeepSeek Flash Latest para el chat y Gemini 3.1 Flash Lite como alternativa de visión. Ambos consumen créditos de OpenRouter. Reemplazar una clave conserva tu selección de visión, incluyendo `- No Model`.

Los paneles se titulan `Proveedores del servidor` y `Proveedores personales`, por lo que la propiedad queda clara al abrirlos.

La mayoría de las funciones usan un modelo a la vez. Para la [generación de imágenes](#choosing-image-models), puedes darle a Tomori varios modelos entre los cuales elegir.

- **Texto**: el modelo de chat principal.
- **Visión**: lee imágenes cuando el modelo de chat no puede.
- **Incrustaciones**: potencia la [base de conocimiento de documentos](/features/knowledge/memory/documents/).
- **Decisión**: un [modelo de decisión](#decision-models) registrado. [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) lo utiliza para decidir cuándo unirse a una conversación.
- **Video**: generación de video.
- **TTS (Diseño de voz)**: habla usando una descripción de voz guardada.
- **TTS (Clon de voz)**: habla usando una muestra de referencia o una voz del proveedor.
- **Voz a texto**: transcribe archivos adjuntos de audio con un modelo de transcripción alojado o un endpoint personalizado. Elige un proveedor y luego su modelo; `- Ningún modelo` detiene la transcripción con la clave del servidor.

La lista de modelos señala el modelo predeterminado de cada proveedor y muestra los precios en dólares estadounidenses. Los modelos de Texto y de Decisión muestran el precio por cada millón de tokens de entrada y salida. OpenRouter cobra por imagen o por millón de tokens de imagen y por segundo de video en la resolución predeterminada de TomoriBot. Para voz, muestra el precio de Fish por millón de bytes UTF-8, el de Seed Audio por segundo de audio y el de Qwen Next por millón de tokens de entrada y salida. Los modelos de imagen que registres tú mismo no muestran ningún precio. Un modelo sin precio indicado no tiene medición de uso o no tiene precio en el catálogo de TomoriBot, así que consulta la página de precios de tu proveedor antes de depender de él.

Las ranuras de voz seleccionan modelos alojados o puntos de conexión personalizados del servidor. En `/personal config` también puedes elegir modelos de voz y transcripción personales.

También puede administrar claves de respaldo para conmutación por error automática y equilibrio de carga en `/providers`.

### Elegir modelos de imagen
<!-- anchor: choosing-image-models -->

En `/config` o `/personal config`, abre `Modelos` > `Cambiar modelos` > `Cambiar modelos de imagen permitidos`.
Marca los modelos que Tomori puede elegir para [imágenes en el chat](/features/capabilities/media-generation/image-generation/) y la generación automática. Si la lista abarca varias páginas, guardar una página deja las demás intactas.

Las selecciones personales reemplazan las del servidor por separado para [NovelAI](/features/integrations/novelai/#image-generation) y todos los demás modelos de imagen. Por ejemplo, puedes usar tu propia clave de NovelAI y seguir usando los modelos de Google del servidor. Los servidores que requieren claves personales solo ofrecen tus propios modelos.

Para registrar otro modelo, selecciona su proveedor o punto de conexión en `/providers` o `/personal providers` y elige `+ Agregar nuevo modelo de Imagen`. En `Uso y descripción`, explica cuándo elegirlo en hasta 160 caracteres, como "Úsalo para editar fotos manteniendo los rostros sin cambios". El modelo de chat recibe este texto, así que omite detalles privados y claves. Marca el nuevo modelo en `Cambiar modelos` cuando quieras que Tomori lo elija por su cuenta.

La opción `model` en `/generate image` y `/novelai generate image` te permite usar un modelo registrado compatible una vez, aunque no esté marcado. La generación manual prefiere un modelo predeterminado marcado y, si no, el primer modelo marcado para ese comando. Si ninguno está marcado, usa el valor predeterminado guardado.

## Modelos de decisiones
<!-- anchor: decision-models -->

Los modelos de decisiones son una categoría independiente en `/providers` y `/personal providers`. Responden preguntas tipadas (sí o no, o una opción entre varias) con probabilidades. El registro no cambia el modelo de chat activo. Elige el modelo de decisión del servidor en `/config` > `Modelos` > `Cambiar modelos`. [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) lo utiliza como su verificador de intervenciones activas para saber cuándo una conversación coincide con los intereses de una persona, a menos que se elija otro verificador en `/config` > `Plugins` > `Natural Nudges`.

OpenRouter es el proveedor nativo admitido. Guarda su clave, abre el menú desplegable de modelos y elige `+ Agregar un modelo de decisiones`. Ingresa un ID de su catálogo de decisiones verificado. El catálogo global mantiene una lista reducida para distintas necesidades: Decider Flash V1.2 (predeterminado, rápido y de bajo costo), Jev 1.14 (mayor precisión), GPT-6 Luna Decisions (entradas más grandes) y Mercury Decide Free (experimentación). Estas funciones siguen las capacidades documentadas; la precisión y los umbrales requieren pruebas con tus propias preguntas. La comprobación semanal del catálogo ofrece nuevas entradas para su revisión. Los registros adicionales pertenecen a su servidor o propietario personal. El descubrimiento nativo proporciona el límite de entrada documentado y los precios. Los catálogos de chat no pueden establecer compatibilidad con decisiones.

Para un servicio personalizado, elige `Agregar nuevo punto de conexión`, luego `Compatible con System One` o `Compatible con OpenAI Decisions` en `Compatibilidad de API`. Guarda la URL base de la API y la credencial Bearer opcional. Su menú desplegable de modelos ofrece `+ Agregar un modelo de decisiones` y hereda ese protocolo. Ingresa el ID de modelo documentado y el límite de tokens de entrada (al menos 512). Jev, Laya y Kev usan compatibilidad con System One. Los puntos de conexión existentes compatibles con chat y nativos de Ollama no ofrecen esta acción.

Los orígenes sin ruta se normalizan a `/v1`. Las versiones explícitas y los prefijos de gateway se conservan intactos: `https://decision.example.invalid/gateway/v1` llama a `/gateway/v1/systemone` para System One o a `/gateway/v1/decisions` para OpenAI Decisions. La comprobación de disponibilidad utiliza `GET <stored-base>/models` sin enviar datos de conversación; no certifica las capacidades del modelo. Los modelos personalizados se registran manualmente a partir de la documentación del servicio cuando el descubrimiento no puede establecer los metadatos de capacidad necesarios.

Abre un registro de decisión guardado para editarlo. Las ediciones personalizadas conservan la identidad exacta del modelo y del punto de conexión. Elige `Eliminar este registro de decisión` en `Acción de registro` para quitarlo mientras conservas la conexión y las credenciales. Al eliminar el proveedor o punto de conexión principal, se eliminan los registros de ese propietario. Otros propietarios conservan las entradas compartidas. Las listas de modelos se paginan después de 18 registros editables utilizando los controles de página existentes.

Los registros y credenciales del proveedor permanecen fuera de las exportaciones e importaciones de personas o configuraciones. El restablecimiento de la configuración conserva los registros guardados; la eliminación principal los limpia explícitamente.

## Endpoints personalizados
<!-- anchor: custom-endpoints -->

Los puntos de conexión personalizados le permiten registrar servicios autohospedados o respaldados por proxy (Ollama, LM Studio, LiteLLM, vLLM, ComfyUI, TTS/STT local) como paquetes de proveedores etiquetados.

- **Alcance del servidor**: abre `/providers` para registrar y editar los puntos de conexión del servidor.
- **Ámbito personal**: abre `/personal providers` para catálogos de modelos personales (consulta [Personalización](/features/knowledge/personalization/#your-own-providers)). Los puntos de conexión de voz personal no se seleccionan de `/personal config`.

Elige una etiqueta que reconozcas en los menús y los informes de voz. Por ejemplo, llama `whisperx` a un servidor WhisperX, elige la transcripción compatible con OpenAI y registra el modelo que ofrece, como `large-v3-turbo`. Una conexión puede agrupar modelos que comparten la misma URL. Los puntos de conexión personalizados de voz y transcripción solo se configuran a nivel del servidor.

Para agregar un punto de conexión personalizado:

1. En `/providers`, elige `+ Agregar nuevo punto de conexión personalizado`.
2. Selecciona la compatibilidad de API y guarda la conexión. Guardar prepara las capacidades soportadas por ese protocolo sin registrar ningún modelo.
3. Selecciona el nuevo punto de conexión y usa su menú desplegable de modelo para registrar una capacidad y un código de modelo exactos. Agregar un modelo lo activa para esa capacidad.
4. Usa el mismo menú desplegable para adjuntar más modelos o editar registros existentes. Los modelos de texto declaran sus propias capacidades en esa forma y los modelos de imágenes declaran qué modos de solicitud admiten.

Los puntos de conexión personalizados de voz y transcripción solo están disponibles para el servidor.

Para TTS y STT, registra el punto de conexión y sus modelos en `/providers`, luego elige y activa el punto de conexión en `/config` > `Modelos` > `Cambiar modelos`. Esas ranuras de voz seleccionan un punto de conexión en lugar de una entrada de catálogo de modelo.

La compatibilidad API determina las rutas de solicitud y las cargas útiles que implementa el servicio, por lo que también determina qué ranuras de capacidad prepara la conexión. Registrar modelos exactos para esas ranuras es un paso aparte, porque el protocolo no se puede inferir de manera confiable únicamente a partir de la URL del punto de conexión.

El modo `Punto de conexión personalizado` de `/setup` realiza los mismos dos pasos dentro del asistente: `Configurar conexión` guarda la compatibilidad, la etiqueta, la URL y el token de autenticación opcional de API detrás de una verificación de accesibilidad, y `Configurar modelo de texto` registra el modelo de texto exacto y sus declaraciones de capacidad. El botón de modelo permanece deshabilitado hasta que se valida la conexión y al volver a guardar la conexión se borra la declaración del modelo porque las declaraciones dependen de la compatibilidad de API. El asistente crea las filas de conexión, proveedor guardado, modelo y modelo activo juntas cuando presiona `Finalizar configuración`. El asistente registra únicamente modelos de texto; Las capacidades de imagen, video, TTS y STT están registradas en `/providers`.

OpenCode Go (`https://opencode.ai/zen/go/v1`) y OpenCode Zen (`https://opencode.ai/zen/v1`) funcionan como puntos de conexión personalizados compatibles con OpenAI. TomoriBot les envía el ID de sesión por conversación que necesitan, derivado de un hash del canal y la persona, por lo que ningún ID de Discord sale del bot.

Para un modelo de texto compatible con OpenAI, elige **Formato de solicitud de texto** al agregar o editar el modelo. **Chat Completions** (el valor predeterminado) envía las solicitudes a `/chat/completions`. **Responses API** usa `/responses`. Por ejemplo, dos modelos pueden compartir `https://gateway.example/v1` y una sola clave mientras usan formatos distintos. La lista de modelos por sí sola no puede indicar qué rutas funcionan. Verifica que tu servicio admita el formato seleccionado y la combinación de herramientas y razonamiento que necesitas. Tomori nunca cambia de formato para reintentar una solicitud.

**Compatibilidades de finalización de chat** se mantiene guardado mientras usas Responses y vuelve a aplicarse si cambias de regreso. Configura el llamado de herramientas, la entrada de imagen y la salida estructurada por separado para cada formato.

Para ver tutoriales completos sobre la ejecución de servidores locales, consulta:

- [Configuración: LLM local](/self-hosting/local-endpoints/setup-local-llm/): Ollama, KoboldCPP, LM Studio, vLLM, LiteLLM.
- [Configuración: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/): generación de imagen y video local.
- [Configuración: ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/): cuenta ChatGPT o CLI del Codex.

## Proveedores compatibles
<!-- anchor: supported-providers -->

Si no tiene el hardware para alojar sus propios modelos, TomoriBot admite una amplia gama de servicios en la nube. No todas las funciones están disponibles en todos los proveedores.

### Proveedores de LLM

| Proveedora | Transmisión | Llamada de herramientas | Entrada de imagen | Incrustaciones | Notas |
|---|---|---|---|---|---|
| Google Géminis | ✅ | ✅ | ✅ | ✅ | Modelos gratuitos disponibles |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | Usa créditos de OpenRouter |
| Antrópico (API) | ✅ | ✅ | ✅ | - | No código Claude |
| NovelAI | ✅ | - | - | - | Los modelos de texto no pueden usar herramientas; consulta [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | Modelos gratuitos disponibles |
| búsqueda profunda | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | Modelos gratuitos; 🟡 ToS = codificación y uso exclusivo del agente |
| Codificación Z.ai | ✅ | ✅ | - | - | Plan de suscripción |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | Incluye versión Express 'gratuita' |
| CLI del códice (a través de ChatMock) | ✅ | ✅ | ✅ | - | [Configuración](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### Generación de imágenes

| Proveedora | Texto a imagen | Imagen a imagen | en pintura | Notas |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | La compatibilidad con referencias e inpainting depende de la [versión del modelo](/features/integrations/novelai/#image-generation). |
| Nvidia | ✅ | - | - | Solo texto a imagen |
| Z.ai | ✅ | - | - | - |

Estas son las capacidades predeterminadas. En `Capacidades de imagen`, marca solo los modos que admitan el modelo y su API. Estos ajustes determinan qué opciones puede usar Tomori con ese modelo.

Para un modelo personalizado compatible con OpenAI que genera imágenes a través de `/chat/completions`, edita el modelo de imagen bajo su punto de conexión en `/providers` o `/personal providers`. Establece `Formato de solicitud de imagen` en `Chat Completions`. El formato Images API convierte la proporción seleccionada en dimensiones en píxeles, como `1024x1024` para imágenes cuadradas. El punto de conexión puede limitar los tamaños que acepta.

Con `Imagen de referencia` activada, el formato API de imágenes envía las imágenes de referencia a `/images/edits` como JSON, al igual que OpenAI. Un servidor que solo acepta imágenes de referencia como archivos subidos no puede usar imágenes de referencia con este formato.

### Generación de video

| Proveedora | Texto a vídeo | Imagen a vídeo | Notas |
|---|---|---|---|
| Google | ✅ | ✅ | Flujo de trabajo de sondeo asíncrono |
| OpenRouter | ✅ | ✅ | Flujo de trabajo de sondeo asíncrono |
| Z.ai | ✅ | ✅ | Flujo de trabajo de sondeo asíncrono |

### Voz y audio
<!-- anchor: voice-and-audio -->

| Proveedor | Texto a voz | Voz a texto |
|---|---|---|
| ElevenLabs | Clon de voz (`eleven_v4`, `eleven_v4_turbo`, `eleven_v3`, `eleven_multilingual_v2`) | ✅ (`scribe_v3`, `scribe_v2`) |
| Google Gemini | Diseño de voz | ✅ |
| Vertex AI (estándar, global) | Diseño de voz | ✅ |
| OpenRouter Fish | Clon de voz | No |
| OpenRouter Seed Audio, Qwen-Audio-3.1-TTS Next | Diseño de voz | No |
| Modelos de transcripción de OpenRouter | No | ✅ |

De forma predeterminada, OpenRouter usa Fish S3 Pro para `Clon de voz` y Seed Audio 1.0 para
`Diseño de voz`. Para agregar otro modelo, abre OpenRouter en `/providers` o `/personal providers`,
elige `+ Agregar nuevo modelo de Voz` e ingresa el ID exacto que aparece en el catálogo de voz
de OpenRouter. Al guardar, el modelo queda seleccionado para el modo que elegiste.

- Elige `Clon de voz` para los modelos que aceptan una grabación de referencia. Usa
  `Etiquetas entre corchetes` para indicaciones como `[laughs]` o `Corchetes + etiquetas pareadas`
  si el modelo también acepta `<whisper>just these words</whisper>`. Elige `Emoji` para dar
  indicaciones con emojis o `Plano` para quitar todas las indicaciones.
- Elige `Diseño de voz` para los modelos que reciben la descripción de la voz, las indicaciones de entonación
  y el guion en un solo prompt. Si el modelo espera una voz predefinida, podría leer la descripción en voz alta.
  En Qwen Next y en los modelos que agregues, el prompt completo tiene un límite de 1,100 caracteres.

Los modelos integrados usan su propio marcado y requieren el modo indicado en la tabla.

#### ElevenLabs
<!-- anchor: elevenlabs -->

ElevenLabs ofrece voces en la nube y transcripción. Al agregar su clave en `/providers`, se selecciona
`eleven_v4` para Clon de voz, y `scribe_v3` para Voz a texto si nada más está transcribiendo.

| Modelo | Uso |
|---|---|
| `eleven_v4` | Predeterminado, interpreta indicaciones entre corchetes como `[whispers]` |
| `eleven_v4_turbo` | Más rápido y usa la mitad de créditos por carácter |
| `eleven_v3` | Interpreta indicaciones entre corchetes |
| `eleven_multilingual_v2` | Para voces ajustadas antes de v3. Quita las indicaciones entre corchetes antes de hablar |

| Para | Haz esto |
|---|---|
| Darle a una persona una voz de ElevenLabs | Asigna la voz en `/config` > `Persona` > `Voz` |
| Clonar una muestra de voz guardada | Asigna la muestra desde la biblioteca de voces y selecciona ElevenLabs para Clon de voz |
| Importar un Instant Voice Clone existente | Selecciona un modelo de Clon de voz de ElevenLabs y luego abre `/config` > `Modelos` > `Parámetros y voces TTS` > `Importar de ElevenLabs` |
| Usar tu propia cuenta | Agrega una clave en `/personal providers` y elige los modelos en `/personal config` |
| Detener las solicitudes en la cuenta del servidor | Quita la clave en `/providers` |

Clonar una muestra crea una voz en la cuenta cuya clave está en uso durante la primera solicitud. Esto
requiere Instant Voice Cloning y un espacio de voz libre. Las personas que comparten una muestra
reutilizan el mismo clon, y el propietario de la cuenta puede descargar el clip desde ElevenLabs. Una
importación necesita un clon que pertenezca a la cuenta de ElevenLabs del espacio de trabajo y une sus
clips en una sola muestra de la biblioteca, que otros modelos de Clon de voz también pueden usar.

Una voz de persona de otra cuenta usa la clave del servidor cuando el respaldo del servidor está
activado. Después de cambiar a otro modelo de Clon de voz, las personas conservan su voz de ElevenLabs
si el nuevo modelo no puede hablar con su muestra o descripción.

Los motores de voz locales están cubiertos en [Autoalojamiento](/self-hosting/). Para búsqueda web integrada y lectura de URL, consulta [Herramientas y extensiones](/features/capabilities/tools-and-extensions/web-search/).
