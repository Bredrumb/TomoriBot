---
title: "Mantenimiento y copias de seguridad"
sidebar:
  order: 5
aiGenerated: true
---

Administra tu instancia autoalojada de TomoriBot con scripts CLI que actualizan el código, crean o
restauran copias de seguridad, rotan claves de cifrado y comprueban tu configuración. Ejecútalos
desde la terminal de tu host o entorno Docker. Para exportaciones y eliminaciones de datos dentro de
Discord, consulta [Manejo de datos](/features/knowledge/data-handling/).

TomoriBot aplica las migraciones de base de datos pendientes al iniciar. Algunas pueden eliminar datos
y no se revierten automáticamente, así que haz una copia de seguridad antes de actualizar o cambiar de
rama.

## Scripts de mantenimiento

| Comando | Descripción |
|---|---|
| `bun run setup` | Abre el asistente de configuración para la instalación base y los módulos opcionales. |
| `bun run update` | Hace una copia de seguridad primero, luego descarga el código más reciente e instala las dependencias, ilustraciones de preajustes, clips de voz y fuentes. |
| `bun run backup` | Crea un paquete en `backups/` con el volcado de tu base de datos y los metadatos de versiones de cifrado requeridos. Los secretos se mantienen separados. |
| `bun run restore-backup` | Restaura la base de datos utilizando claves de cifrado aprovisionadas por separado (`--latest` o `--from backups/<dir>`). |
| `bun run backup:personas` | Exporta solo personas, con memorias del servidor, de todos los servidores. Vuelve a importarlas con `/persona import`. No puede restaurar una base de datos. |
| `bun run nuke-db` | Elimina todas las tablas (inicia el bot después para reinicializar). |
| `bun run purge-commands` | Borra todos los comandos de barra de Discord registrados. |
| `bun run rotate-keys --bot-stopped` | Vuelve a cifrar todos los campos cifrados con la versión de clave actual. |
| `bun run env-doctor` | Comprobación de solo lectura de tu configuración: enumera las entradas de `.env` que nada lee (solo nombres, nunca valores) y dónde se usa cada variable. |

| Comando | Necesita en el host |
|---|---|
| `bun run backup`, `bun run update` | `pg_dump` en tu PATH |
| `bun run restore-backup` | `psql` en tu PATH |
| `bun run update --docker` | Bun, Git y Docker. La copia de seguridad se ejecuta en el contenedor, así que no necesita herramientas de PostgreSQL |

Para avatares locales, conserva los webhooks administrados de TomoriBot. Eliminarlos impide que el bot
edite mensajes de webhook más antiguos.

## Actualización

Detén el bot en ejecución, registra el commit actual con `git rev-parse HEAD` y luego ejecuta el
actualizador que hace una copia de seguridad primero:

```sh
bun run update
```

- Hace una copia de seguridad de la base de datos, descarga el código e instala las dependencias y los
  recursos. Haz una copia de seguridad de los archivos multimedia y las claves de cifrado por separado.
- Agrega `--build` si ejecutas desde `dist/`. Para Compose, consulta
  [Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups).
- Prueba las ramas en una base de datos independiente, porque volver atrás no deshace las migraciones.
- Si una migración falla, mantén el bot detenido, revisa los registros y sigue los
  [pasos de restauración](#database-backups-and-recovery-keys) antes de regresar a la versión previa.

### Cambios de entorno

- Ejecuta `bun run env-doctor` para encontrar configuraciones no utilizadas en `.env`.
- Los enfriamientos de comandos usan `COMMAND_COOLDOWN_SCALE` (`1` por defecto; `0` desactiva los
  enfriamientos).
- Los servidores locales de TTS ya no aceptan las configuraciones anteriores de token de portador, y
  cada motor usa su propia configuración de puerto. Revisa
  [Acceso a la red](/self-hosting/local-endpoints/text-to-speech/#network-access) antes de exponerlos
  fuera de tu máquina.

## Copias de seguridad

```sh
bun run backup
```

Los paquetes se guardan en `backups/` o `TOMORI_BACKUP_DIR`. Con Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

Compose monta el directorio `backups/` del host dentro del contenedor, así que los paquetes quedan en
el host.

| Datos | En un paquete de base de datos | Cómo respaldarlos |
|---|---|---|
| Base de datos y versiones de cifrado requeridas | Sí | `bun run backup` |
| `.env` y claves de cifrado | No | Conserva cada versión de clave en un almacenamiento protegido. Las credenciales cifradas con una clave perdida no se pueden recuperar |
| Archivos multimedia locales en `data/` (avatares, muestras de voz, `data/custom-expressions/`) | No | Copia el directorio y restáuralo en las mismas rutas |
| Expresiones en GCS o S3 | No | Haz una copia de seguridad de los objetos en `custom-expressions/` y restáuralos en el mismo bucket |
| Expresiones vinculadas | No | Dependen de sus hosts externos |

Los paquetes contienen datos privados, así que protégelos. Los paquetes más antiguos pueden contener
secretos en `config.env`. La restauración no lo carga: revísalo en privado y proporciona las claves a
través de tu fuente habitual de secretos.

### Copias de seguridad automáticas

Fuera de producción, el inicio crea una copia de seguridad cuando la versión del bot cambia o la
última copia de seguridad es más antigua que el intervalo. Docker Compose lo hace dentro del
contenedor de la aplicación.

| Variable | Por defecto | Efecto |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | `false` desactiva las copias de seguridad automáticas |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | Antigüedad mínima de la última copia de seguridad antes de crear una nueva |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | Copias de seguridad conservadas |

Las copias de seguridad automáticas no incluyen archivos multimedia ni claves de cifrado.

## Copias de seguridad de la base de datos y claves de recuperación
<!-- anchor: database-backups-and-recovery-keys -->

Para restaurar una copia de seguridad confiable:

1. Detén todas las instancias del bot. Configura la base de datos de destino, el token de Discord y las claves de cifrado originales.
2. Instala `psql` y las extensiones de base de datos requeridas, incluyendo `pgvector`. La cuenta de
   la base de datos debe poder habilitar `pgcrypto`, o un administrador debe habilitarlo primero.
3. Ejecuta `bun run restore-backup --latest` o `bun run restore-backup --from "backups/<bundle-directory>"`.
   Revisa el destino y confirma las solicitudes. La restauración comprueba las claves antes de ejecutar SQL destructivo.
4. Ejecuta `bun run audit-keys` y `bun run rotate-keys --dry-run` antes de reiniciar. Si las credenciales necesitan
   migración, ejecuta `bun run rotate-keys --bot-stopped` y audita nuevamente.

Si la restauración falla, mantén el bot detenido: las declaraciones SQL anteriores ya pueden haber
modificado la base de datos.

Con Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## Rotación de claves de cifrado
<!-- anchor: rotating-encryption-keys -->

1. Haz una copia de seguridad de la base de datos y conserva todas las claves existentes en un almacenamiento protegido. Prueba la recuperación en una base de datos desechable antes de retirar cualquier clave.
2. Genera una nueva clave con `openssl rand -base64 32`. Agrégala a la fuente de secretos del bot como `CRYPTO_SECRET_V<version>` y selecciónala con `CRYPTO_SECRET_CURRENT`. Conserva las versiones anteriores; `CRYPTO_SECRET` es V1.
3. Detén todas las instancias del bot y los procesos que escriben credenciales. Usa la misma fuente de secretos y configuración de base de datos que el bot; los scripts de producción también necesitan `RUN_ENV=production`.
4. Ejecuta `bun run audit-keys` y `bun run rotate-keys --dry-run`. Ambos deben tener éxito antes de continuar.
5. Ejecuta `bun run rotate-keys --bot-stopped`, luego `bun run audit-keys`. Si cualquiera de los dos falla, mantén el bot detenido y todas las versiones de claves disponibles mientras solucionas la falla.
6. Prueba una base de datos desechable restaurada con la clave actual conservada. Prueba las copias de seguridad anteriores con sus claves archivadas antes de eliminar versiones antiguas de la fuente activa de secretos. Conserva las claves archivadas mientras existan sus copias de seguridad, luego reinicia el bot.

`--bot-stopped` registra tu confirmación; no puede detectar otra instancia en ejecución ni borrar su caché de credenciales.

## Limpieza de claves de API inactivas
<!-- anchor: inactive-api-key-cleanup -->

Establece `API_KEY_INACTIVITY_DAYS` en un número entero positivo y reinicia el bot para eliminar las
claves de API almacenadas que no se usan. Déjalo sin definir para conservarlas.

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **Qué cuenta como uso:** cualquier solicitud autenticada, incluidas las respuestas fallidas del
  proveedor. Las claves que nunca se usaron envejecen desde que se agregaron o reemplazaron. Las claves
  existentes recibieron un período de gracia completo cuando se instaló el seguimiento por primera vez.
- **Activarlo más adelante:** el seguimiento se ejecuta aunque la eliminación esté desactivada, así que
  habilitar el ajuste puede eliminar de inmediato claves que ya estaban inactivas.
- **Cuándo se ejecuta:** al iniciar y cada hora, en lotes limitados en el proceso principal.
- **Qué cubre:** claves de API del servidor, personales, de rotación adicional y de servicios
  opcionales. Los ajustes de modelos guardados se conservan, y una clave de rotación adicional apta
  puede reemplazar a una principal vencida. Las credenciales del host, como Vertex ADC, no se tocan.
- **Restaurar el servicio:** vuelve a ingresar la clave en `/providers` o `/personal providers`. Es
  posible que los modelos de voz deban seleccionarse de nuevo.

La eliminación no revoca una clave en su proveedor ni la borra de las copias de seguridad conservadas.
Revoca las claves comprometidas en la consola del proveedor y elimina a mano los recursos del
proveedor, como las voces creadas.

## Reinstalación limpia

`bun run nuke-db` elimina todas las tablas. Iniciar el bot después reconstruye el esquema, las
semillas y las migraciones desde cero. Nunca lo ejecutes sin una copia de seguridad reciente de
`bun run backup`, para que aún puedas revertir.
