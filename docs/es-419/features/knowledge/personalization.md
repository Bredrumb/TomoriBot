---
title: "Personalización"
sidebar:
  order: 3
---

TomoriBot puede recordar datos personales, nombres personalizados y credenciales de proveedores de IA que lo siguen en cada servidor que comparte con ella. Puede administrar estas configuraciones con los comandos `/personal` sin alterar la configuración compartida de ningún servidor.

## Memorias personales

Los datos que ella aprende o recuerda sobre ti te siguen entre servidores. Administrarlos (agregar, eliminar, exportar o borrar contexto) se trata en la página [Memoria](/es-419/features/knowledge/memory/long-term-memory/#personal-vs-server-memories).

## Perfil y nombres conscientes de la persona

Configura cómo TomoriBot se dirige y se refiere a ti en todos los servidores en `/personal config` > `Perfil`.

### Detalles del perfil

En `/personal config` > `Perfil` > Preferencias generales, la sección **Acerca de ti** almacena tres preferencias opcionales e independientes:

- **Identidad de género**: tu descripción de género.
- **Pronombres**: tus pronombres preferidos.
- **Estilo de dirección**: elige la variante de nombre masculino, femenino o neutral de una persona. Neutral es el valor predeterminado.

TomoriBot nunca infiere un campo de otro. Los campos en blanco se borran y se omiten en el contexto del mensaje. Los campos de perfil sin procesar están expuestos a la IA solo cuando su nivel de privacidad está establecido en `Ninguno`.

La sección **Interfaz** te permite configurar tu desplazamiento numérico UTC (-12 a +14) o hacer coincidir el valor predeterminado del servidor. Las fracciones de media hora y un cuarto de hora también funcionan: escribe `5:30` o `5.5` para la India, `5:45` para Nepal. TomoriBot almacena solo este desplazamiento numérico, nunca una ubicación geográfica o zona horaria de IANA, por lo que no sigue los cambios de horario de verano por sí solo.

### Herencia de nombres

En `/personal config` > `Perfil` > Preferencias generales o Preferencias específicas de persona, puede establecer un apodo, prefijo o sufijo:

- **Alcance global**: se aplica a todas las personas a menos que se anule.
- **Ámbito de persona**: se aplica solo a un linaje de persona específico en todos los servidores.

Los nombres se resuelven del más específico al menos específico:

1. **Preferencia de persona**: apodo personalizado establecido para esa persona.
2. **Preferencia global**: apodo personalizado establecido para todas las personas.
3. **Discord nombre para mostrar**: el nombre para mostrar de su servidor en vivo.

Dejar su apodo global en blanco le permite a TomoriBot seguir su nombre para mostrar Discord automáticamente, incluidos cambios futuros. Al guardar un apodo global personalizado, se congela ese valor hasta que lo borre.

Los prefijos y sufijos se heredan de la misma manera. Por ejemplo, un prefijo de un nivel y un sufijo de otro se pueden combinar en `Master Mirri-san`. Para evitar que una persona use un título que genera por sí sola, pregúntale directamente en el chat ("deja de llamarme Maestro"); que suprime el título de esa persona y deja intactas a otras personas.

Los administradores de servidores configuran los valores predeterminados de personas en todo el servidor en `/config` > `Persona` > `Identidad y personalidad`. Cuando la capacidad de `Actualizaciones de Información del Usuario` está habilitada, las personas también pueden actualizar los detalles de su perfil cuando se les solicite durante la conversación.

## Tus propios proveedores
<!-- anchor: your-own-providers -->

Los proveedores personales permiten que sus propias solicitudes utilicen sus propias claves y modelos API en lugar de los valores predeterminados del servidor. Esto es "traiga su propia clave" (BYOK) a nivel de usuario individual.

Hay dos alcances disponibles:

- **Predeterminado del servidor**: credenciales compartidas y modelos configurados en `/providers` y `/config` > `Modelos` por los administradores del servidor. Se aplica a todos en el servidor.
- **Ajuste personal**: credenciales y modelos configurados en `/personal providers` y `/personal config`. Se aplica solo a tus solicitudes en todos los servidores donde usas TomoriBot.

### Configuración

1. Ejecuta `/personal providers` para guardar un proveedor (su clave API está cifrada). Guardar un proveedor permite que su texto personal se anule inmediatamente con el modelo predeterminado de ese proveedor.
2. Ejecuta `/personal config` > `Modelos` > `Cambiar modelos` para seleccionar un modelo diferente para tu ajuste personal de texto.
3. Regrese a `/personal providers` siempre que necesite actualizar credenciales, administrar puntos de conexión personalizados o agregar registros de modelos personalizados.

Al cambiar una capacidad del valor predeterminado del servidor a un ajuste personal se muestra un mensaje de confirmación antes de guardar. Al actualizar las credenciales de un proveedor que ya usas, se omite la confirmación.

Los registros de pensamiento te atribuyen los turnos que usan tu clave personal. Puedes ajustar los parámetros de tu modelo personal (temperatura, top-p, límites de tokens) en `/personal config` > `Modelos` > Samplers & Parameters. Para registrar puntos de conexión personalizados privados, consulta [Puntos de conexión personalizados](/es-419/features/setup-administration/providers-and-models/#custom-endpoints).

### Manejo de errores y respaldo

Si una solicitud falla mientras usa su proveedor personal, los consejos de error lo dirigen a sus comandos personales (`/personal providers`, `/personal config`) en lugar de a la configuración del servidor.

En `/personal config` > `Modelos` > `Alternativas` puedes enumerar hasta cinco modelos alternativos. Pueden provenir de cualquiera de tus proveedores guardados y se prueban en orden cuando tu modelo de texto personal falla. Al cambiar tu modelo de texto personal se conserva la lista, pero se elimina el nuevo modelo de ella si ya estaba allí.

Cuando todos los modelos de su ruta de texto personal fallan, TomoriBot puede recurrir al modelo de texto predeterminado del servidor en lugar de fallar silenciosamente. Las reservas del servidor se ejecutan en las credenciales del servidor, cuentan con la cuota de texto del servidor y muestran un botón `Respaldo utilizado` con detalles.

Puede deshabilitar el respaldo del servidor en `/personal config` > `Modelos` > Respaldos en `Respaldo al modelo del servidor`. La configuración es para toda la cuenta y está habilitada de forma predeterminada.

:::note[BYOK-required servers]
Un servidor puede requerir que los miembros proporcionen sus propias claves API a través del modo Usuario BYOK ([Moderación del servidor](/es-419/features/setup-administration/server-moderation/#user-byok-bring-your-own-key)). Cuando está habilitado, sus mensajes requieren un proveedor personal configurado antes de que TomoriBot responda, y las rutas personales fallidas no recurren a las credenciales del servidor.
:::

## Otros ajustes personales

Usa `/personal config` para personalizar funciones adicionales:

- **Apariencia** (`Perfil` > `Apariencia`): guarda las etiquetas de apariencia de estilo booru que se utilizan cada vez que una [generación de imagen](/es-419/features/capabilities/media-generation/image-generation/#tag-customization) hace referencia a ti. Envía un cuadro vacío para borrarlas.
- **Controles de privacidad** (`Privacidad` > `Controles de privacidad`): elige tu nivel de visibilidad (`Ninguno`, `Parcial` o `Completo`), activa o desactiva la memoria a corto plazo compartida entre servidores, o desactiva las [Menciones de personas](/features/chatting-personality/natural-nudges/#ping-user) para que las personas nunca te mencionen para iniciar una conversación.
- **Modos de respuesta** (`Avanzado` > `Modos de Respuesta`): alterna tu ajuste personal para [Modo de activación deliberada](/es-419/features/chatting-personality/chatting-and-triggers/#deliberate-trigger-mode).
- **Suplantación** (`Avanzado` > `Imitación`): establece un mensaje reutilizable que se utilizará cuando alguien invoque `/impersonate user` por ti.

## Enfoque personal
<!-- anchor: personal-spotlight -->

El enfoque personal limita qué personas puedes activar en un canal específico y, opcionalmente, asigna una persona alternativa de activación automática para tus mensajes allí. Se limita a ti y a un canal: no afecta a nadie más en el servidor.

Para configurar un enfoque en `/personal config` > `Avanzado` > `Enfoque personal`:

1. Selecciona una duración en horas (ingresa `0` para mantenerla activa hasta que se elimine manualmente).
2. Elige el canal de destino.
3. Selecciona las personas que quieres permitir en tu enfoque personal.
4. Opcionalmente, elige una de esas personas como tu **persona personal de activación automática** (la que responde de forma predeterminada a tus mensajes en ese canal). Las menciones explícitas aún pueden apuntar a cualquier persona permitida. Presiona `Guardar enfoque` para omitir la configuración de una persona de activación automática.

Si el servidor tiene más de 50 personas, el selector las muestra en grupos de 50.
En un mismo enfoque personal solo puedes combinar personas del mismo grupo.

### Reglas del enfoque personal

- El enfoque personal solo limita el acceso: no puedes activar personas excluidas de tu lista.
- Respeta los permisos personales a nivel de servidor configurados en `/moderation`.
- Las transferencias de proxy de persona están restringidas a personas incluidas en tu lista del enfoque personal.

Administra o elimina enfoques en `/personal config` > `Avanzado` > `Enfoque personal` (desmarca las entradas para eliminarlas; los enfoques con duración caducan automáticamente). En `/help`, elige `Avanzado` > `Enfoque personal` para obtener un resumen rápido.
