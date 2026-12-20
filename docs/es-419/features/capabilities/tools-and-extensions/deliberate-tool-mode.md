---
title: "Modo de herramientas deliberado"
sidebar:
  order: 4
---

El modo de herramientas deliberado es experimental. Muestra al modelo las herramientas de tareas solo cuando un mensaje parece necesitarlas. Esto reduce el tamaño del prompt y puede ayudar a que los modelos locales o pequeños respondan más rápido. El modelo sigue decidiendo si usa una herramienta disponible.

## Cómo funcionan los activadores

TomoriBot usa palabras clave y patrones de expresiones regulares para detectar solicitudes comunes, como buscar en la web, establecer recordatorios y generar imágenes. La coincidencia es de mejor esfuerzo: una frase desconocida podría no habilitar la herramienta adecuada. Los seguimientos reconocidos, como «hazlo de nuevo», pueden reutilizar una solicitud reciente de herramienta.

Por ejemplo, estos mensajes pueden habilitar las herramientas correspondientes:

```text
Search the web for local events.     → búsqueda web
Generate an image of a red panda.   → generación de imágenes
Do that again, but with a hat.      → seguimiento de una herramienta reciente
```

Los patrones buscan palabras en lugar de comprender la solicitud. Por ejemplo, una solicitud de imagen puede coincidir con este patrón, que busca una acción seguida de una palabra relacionada con imágenes:

```regex
\b(generate|create|make|draw)\b.*\b(image|picture|photo|pic|img)\b
```

También busca archivos adjuntos y enlaces en el mensaje activador o en el mensaje al que responde. Los medios en otras partes de la conversación no activan su herramienta de lectura. Se comprueban los activadores de todos los idiomas compatibles sin importar tu configuración de idioma.

La selección de stickers puede permanecer disponible para respuestas espontáneas, y la memoria a corto plazo puede actualizarse sin una solicitud. Los permisos y restricciones normales siguen vigentes.

## Configuración

Los administradores del servidor pueden habilitar el modo y agregar activadores personalizados en `/config` > `Comportamiento` > `Comportamiento experimental`. Los usuarios pueden cambiar el modo para sí mismos en `/personal config`.

Para que el bot pueda elegir una habilidad, abre `/skills manage`, selecciona la habilidad y completa el campo `Cuándo usarla` en `Editar habilidad`. En el modo de herramientas deliberado, pídele «Ejecuta la habilidad Ponme al día» o agrega un activador para `Habilidades del servidor`, como «ponme al día». También puedes elegir una habilidad directamente con `/skill` sin configurar un activador.

:::tip
Si una frase que usas con frecuencia no activa una herramienta, agrégala como activador personalizado. Un `*` al final de una frase literal coincide con palabras que empiezan con ella: `remind*` coincide tanto con `reminder` como con `reminding`. Los activadores personalizados también pueden usar expresiones regulares.
:::

Si hay un canal de registro configurado, las llamadas exitosas a herramientas incluyen el activador que hizo que la herramienta estuviera disponible.
