---
title: "Configuración: ComfyUI"
aiGenerated: false
sidebar:
  label: "ComfyUI"
  order: 3
---

TomoriBot puede generar imágenes y videos a través de tu propia instancia de [ComfyUI](https://github.com/comfyanonymous/ComfyUI). Controla ComfyUI enviando un flujo de trabajo en formato API con tu prompt/tamaño sustituido, y luego sondea el punto de conexión `/history` de ComfyUI hasta que la salida esté lista.

Para crear o editar un flujo de trabajo compatible con TomoriBot (los marcadores de posición `{TOMORI_*}`), consulta el [README de flujos de trabajo](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows) en GitHub.

:::note[No se necesitan variables de entorno]
ComfyUI se registra a través de comandos de barra de Discord y se almacena cifrado en la base de datos. Consulta el [centro de puntos de conexión locales](/self-hosting/local-endpoints/).
:::

## Requisitos de hardware

La generación de imágenes y videos está limitada por la GPU: el costo principal es la VRAM (la memoria de tu tarjeta gráfica, independiente de la RAM del sistema), determinada por el checkpoint del modelo que carga tu flujo de trabajo. Se recomienda encarecidamente una GPU NVIDIA. Los dos flujos de trabajo incluidos en TomoriBot son modelos modernos, más pesados que SDXL:

| Flujo de trabajo incluido | Modelo base | VRAM práctica | Notas |
|---|---|---|---|
| Anima v1 (imagen) | Qwen-Image (~20B), fp8 | ~16 GB mínimo · 24 GB cómodo | El codificador de texto + VAE añaden ~8-10 GB de sobrecarga. Por debajo de 16 GB, usa una versión GGUF + `--lowvram`. |
| Bucle i2v WAN (video) | Wan 2.2 14B, fp8 + LoRAs LightX2V de 4 pasos | ~16 GB funcional · 24 GB+ cómodo | La opción más pesada: espera minutos por clip. Descarga el codificador de texto UMT5 a la RAM (`t5_cpu`, requiere 24 GB+ de RAM del sistema) en tarjetas más pequeñas. |

Ambos checkpoints incluidos ya están cuantizados en fp8 para ajustarse a tarjetas de consumo. Si dispones de menos VRAM, cambia la UNET por una cuantización más pequeña y habilita `--lowvram` o la descarga a CPU en ComfyUI. La difusión únicamente por CPU resulta poco práctica (muchos minutos por imagen, y aún más para video) y puede exceder la ventana de sondeo de TomoriBot, por lo que una GPU es efectivamente indispensable para el uso regular.

:::tip[Reducción adicional: elige una cuantización GGUF]
Para reducir aún más el tamaño, descarga una compilación GGUF del modelo desde Hugging Face: el código en nombres como `Q4_K_M` / `Q5_K_M` indica los bits por peso, y 4 bits (Q4) o 5 bits (Q5) suele ser el punto óptimo que conserva la mayor parte de la calidad por una fracción del espacio de fp8/fp16. Cargar UNETs GGUF en ComfyUI requiere el nodo personalizado [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF).
:::

## 1. Ejecuta ComfyUI con la API habilitada

Instala ComfyUI según [su README](https://github.com/comfyanonymous/ComfyUI). Para un bot en la misma máquina, o un conector de Cloudflare Tunnel en esta PC, mantenlo en bucle invertido:

```sh
python main.py --listen 127.0.0.1 --port 8188
```

Para el bot de producción alojado por separado, sigue el [perfil de ComfyUI de la guía de Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).
Proporciona un punto de conexión HTTPS público mientras ComfyUI permanece en bucle invertido. Usa la URL de ese túnel al registrarlo abajo; revisa los [riesgos conocidos](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/#known-risks) de la guía si lo compartes sin autenticación.

Para un bot en Docker o en una LAN de confianza, vincularlo a `0.0.0.0` permite que el bot alcance el puerto del host.
Restringe el acceso con el firewall del host; cualquiera que pueda acceder a un ComfyUI sin autenticación puede enviar flujos de trabajo.
Una instancia de TomoriBot que no sea de producción también necesita `ALLOW_PRIVATE_NETWORK` para admitir el host y puerto del punto de conexión.
Confirma que la API local responde:

```sh
curl http://127.0.0.1:8188/system_stats
```

Si deseas probarlo, carga los checkpoints del modelo requeridos por el flujo de trabajo elegido y realiza una generación manual en la interfaz web de ComfyUI para confirmar que funcione de extremo a extremo antes de vincular TomoriBot.

## 2. Obtén un flujo de trabajo de TomoriBot

Descarga un flujo de trabajo en formato API listo para usar. Puedes encontrar ejemplos en el repositorio en [`assets/comfyui-workflows/`](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows):

| Flujo de trabajo | Modos |
|----------|-------|
| Anima v1 (imagen) : `tomoribot-anima-v1-comfyui.json` | `txt2img`, `img2img`, `inpaint` |
| Bucle i2v WAN (video) : `tomoribot-wan-i2v-loop-video.json` | imagen a video |

Estos archivos están en formato API (el JSON que ComfyUI exporta mediante *Save (API Format)*), no el formato de guardado regular de la interfaz de usuario. Si creas tu propio flujo de trabajo, debe contener los marcadores de posición `{TOMORI_*}` que TomoriBot sustituye (prompt, ancho/alto, semilla, imágenes de referencia, etc.). Consulta el [README de flujos de trabajo](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows) y la página `Puntos de conexión personalizados` bajo `Proveedores` en `/help`.

## 3. Regístralo en Discord

Ejecuta `/providers` o `/personal providers` y elige `+ Agregar nuevo punto de conexión personalizado`.

| Campo | Valor para ComfyUI |
|-------|-------------------|
| `Etiqueta del punto de conexión` | Un nombre que elijas, p. ej. `home-comfy` |
| `URL del punto de conexión` | Usa `http://127.0.0.1:8188` en la misma máquina o tu URL del túnel, p. ej. `https://engine.example.com`. Omite `/v1`. |
| `Compatibilidad de API` | `ComfyUI` |
| `Token de autenticación` | Déjalo en blanco a menos que la puerta de enlace de tu punto de conexión requiera una clave de cliente |

Selecciona la conexión guardada y elige `+ Agregar nuevo modelo de Imagen` o `+ Agregar nuevo modelo de Video` según tu flujo de trabajo. Ingresa el nombre de código exacto del checkpoint y sube el `.json` del flujo de trabajo del Paso 2 en `Flujo de trabajo de ComfyUI`.

Para imágenes, completa `Uso y descripción` para que Tomori sepa cuándo elegir este flujo de trabajo. Por ejemplo, describe Anima turbo como "Bocetos anime rápidos y cambios de atuendo" y Anima detallado como "Retratos anime terminados con rostros y manos detallados".

Para los flujos de trabajo de Anima, marca `Texto a imagen`, `Imagen de referencia` y `Repintado (inpainting)` en `Capacidades de imagen`. `Imagen de referencia` es lo que permite a Tomori dibujar a un usuario o una persona a partir de su referencia de personaje.

Abre `/config` para una conexión del servidor o `/personal config` para la tuya. En `Modelos` > `Cambiar modelos` > `Cambiar modelos de imagen permitidos`, marca cada flujo de trabajo que Tomori puede elegir en el chat. Para probar un flujo de trabajo específico, selecciona su modelo en `/generate image`. Los nuevos modelos de video se activan automáticamente.

## Solución de problemas

- **Inaccesible al agregar:** Para producción, revisa el túnel, la ruta `/system_stats` y la clave de cliente si tu puerta de enlace requiere una.
  Para Docker o una LAN de confianza, revisa el proceso en escucha, el firewall, la dirección del host y la habilitación de red privada en TomoriBot.
- **La generación nunca finaliza:** TomoriBot sondea `/history` hasta que aparece el resultado. Los inicios en frío y los modelos grandes ejecutados en CPU pueden sobrepasar la ventana de sondeo.
- **Prompt o tamaño ignorados, o dimensiones de salida incorrectas:** al flujo de trabajo le faltan los marcadores de posición requeridos `{TOMORI_*}`, o se subió una exportación de la interfaz gráfica en lugar del formato API.
- **Capacidad incorrecta:** un flujo de trabajo de `image` registrado bajo `video` (o viceversa) no se ejecutará. Agrégalo nuevamente bajo la capacidad correspondiente.
