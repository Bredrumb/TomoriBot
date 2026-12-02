---
title: "Compatibilidad con proxy de mensajes"
head:
  - tag: title
    content: "TomoriBot | Compatibilidad con PluralKit y PluralBuddy para sistemas plurales en Discord"
description: "Usa mensajes enviados mediante PluralKit o PluralBuddy con TomoriBot para que cada alter o miembro del sistema tenga su propia identidad y memorias personales."
sidebar:
  order: 3
---

TomoriBot funciona con mensajes enviados mediante [PluralKit](https://pluralkit.me/) y [PluralBuddy](https://pluralbuddy.app/). Cuando está habilitado, responde directamente a tus mensajes de webhook y trata a cada miembro del sistema o alter como una persona con su propio nombre, perfil y memorias personales.

## Cómo habilitarlo

Ejecuta `/personal message-proxy` y elige tu servicio:

- `/personal message-proxy service:pluralkit`
- `/personal message-proxy service:pluralbuddy`
- `/personal message-proxy service:none` para desactivarlo

Ejecuta el comando en la cuenta de Discord que envía tus mensajes. La configuración sigue a tu cuenta entre servidores, así que los miembros del sistema no necesitan activarla individualmente. Si no usas un bot proxy, déjala en `none` para evitar retrasos en tus mensajes normales.

:::tip
Configurar el servicio como `none` no elimina los alters que TomoriBot ya guardó. Sus perfiles y memorias siguen disponibles mediante `/personal config identity:` y `/personal memories identity:`, así que puedes volver a activar el servicio sin perderlos.
:::

Una vez que TomoriBot haya respondido a un alter al menos una vez, puedes personalizar su perfil y memorias con la opción `identity`:

- `/personal config identity:` para configurar su apodo, pronombres o apariencia
- `/personal memories identity:` para ver o editar sus memorias personales

Los ajustes de toda la cuenta, como niveles de privacidad, claves de API, cuotas y enfriamientos, permanecen en tu cuenta principal de Discord y se aplican a todos tus alters.

## PluralKit y PluralBuddy

### PluralKit
<!-- anchor: pluralkit -->

Funciona sin configuración adicional. La primera vez que TomoriBot conoce a un miembro, importa automáticamente su biografía pública de PluralKit como memoria inicial y sus pronombres públicos en su perfil. Las descripciones públicas del sistema también se incluyen en el contexto.

:::tip
TomoriBot no vuelve a leer la biografía de PluralKit de un miembro después de verificarlo por primera vez. Si la cambia después, actualiza la memoria guardada con `/personal memories identity:`.
:::

### PluralBuddy
<!-- anchor: pluralbuddy -->

Tu alter debe usar el modo de proxy `webhook` o `both` de PluralBuddy (el modo de solo apodo no se detecta). Quienes usen autoalojamiento deben completar la [configuración de OAuth de PluralBuddy](/self-hosting/pluralbuddy-oauth/) antes de que los usuarios puedan seleccionarlo.

*(Tupperbox no es compatible porque no ofrece una API de verificación con la que TomoriBot pueda confirmar quién envió un mensaje de webhook. Para detalles técnicos sobre la verificación y la correlación de mensajes, consulta la [arquitectura de proxy de mensajes](/architecture/integrations/message-proxy/) y la [arquitectura del adaptador de PluralKit](/architecture/integrations/pluralkit/).)*
