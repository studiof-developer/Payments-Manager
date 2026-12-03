<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/logo-horizontal-dark.svg">
    <img src="branding/logo-horizontal.svg" alt="Payments Manager · for Brands Clothing SAS" width="420">
  </picture>
</p>

<p align="center"><b>Cada pago, a tiempo.</b><br>
Plataforma autoalojada para controlar las suscripciones y membresías de la empresa, avisar por Telegram antes de cada vencimiento y dejar registro de quién pagó qué, cuándo y con qué soporte.</p>

<p align="center">
  <img alt="Node 24+" src="https://img.shields.io/badge/Node-24%2B-339933?logo=node.js&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-integrado-044a64?logo=sqlite&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Dokploy-2496ed?logo=docker&logoColor=white">
  <img alt="Telegram" src="https://img.shields.io/badge/Avisos-Telegram-26a5e4?logo=telegram&logoColor=white">
</p>

![Inicio de sesión](docs/img/login.png)

> Todas las capturas usan **datos ficticios**.

## Contenido

[Pantallas](#pantallas) · [Qué hace](#qué-hace) · [Cómo funciona](#cómo-funciona) · [Primer ingreso](#primer-ingreso) · [Despliegue en Dokploy](#despliegue-en-dokploy) · [Telegram](#conectar-telegram) · [Correr en local](#correr-en-local) · [Seguridad](#seguridad) · [Estructura](#estructura-del-proyecto)

## Pantallas

| Inicio | Membresías |
|---|---|
| ![Inicio](docs/img/inicio.png) | ![Membresías](docs/img/membresias.png) |
| **Pagos** | **Calendario** |
| ![Pagos](docs/img/pagos.png) | ![Calendario](docs/img/calendario.png) |
| **Equipo y roles** | **Notificaciones** |
| ![Equipo](docs/img/equipo.png) | ![Notificaciones](docs/img/notificaciones.png) |
| **Modo claro** | **Primer ingreso** |
| ![Modo claro](docs/img/inicio-claro.png) | ![Cambio de contraseña](docs/img/cambio-clave.png) |

<p align="center">
  <img src="docs/img/movil-login.png" alt="Inicio de sesión en el celular" width="260">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/img/movil-inicio.png" alt="Inicio en el celular" width="260">
</p>

## Qué hace

| | Módulo | Detalle |
|---|---|---|
| 🏠 | **Inicio** | Cola de pagos, vencidas, cobros sin fecha, gasto fijo por área y alertas de configuración |
| 🗂️ | **Membresías** | Tarjetas o lista; crear, editar, duplicar, archivar y restaurar; logo, color y plan |
| 💳 | **Pagos** | Día, hora, quién avisó, quién pagó, valor, método, próxima fecha y comprobante (PDF o imagen, máx. 3 MB). Se puede corregir y anular |
| 📅 | **Calendario** | Cobros por mes; se abre y se paga desde el día |
| 📊 | **Reportes** | Pagado por mes y área, quién ha pagado, soportes pendientes y exportación a Excel |
| 👥 | **Equipo** | Usuarios, roles, invitaciones de un solo uso y desactivación con reasignación |
| 🔔 | **Notificaciones** | Reglas configurables, plantilla con vista previa, horas de silencio y registro de envíos |
| ⚙️ | **Catálogos** | Áreas, formas de pago y auditoría de cambios |

**Cobros fijos y variables.** Los fijos tienen fecha y valor estables. Los variables (consumo o umbral) se registran cuando ocurren; si tienen día de referencia, también reciben avisos.

### Roles

| Acción | Administrador | Responsable | Solo lectura |
|---|:---:|:---:|:---:|
| Ver y exportar | ✅ | ✅ | ✅ |
| Registrar pagos y editar **lo que tiene a cargo** | ✅ | ✅ | — |
| Crear y archivar membresías | ✅ | — | — |
| Equipo, reglas, catálogos y auditoría | ✅ | — | — |

## Cómo funciona

### Arquitectura

```mermaid
flowchart LR
  U["🖥️ Navegador / 📱 celular"] -- HTTPS --> A
  subgraph C["Contenedor Docker"]
    A["Express<br/>API JSON + interfaz React"]
    S["Planificador<br/>(cada 10 min)"]
    A --- D[("SQLite<br/>/data/app.db")]
    S --- D
    S --> B["Copia diaria<br/>/data/backups"]
  end
  S -- avisos --> T["🤖 Bot de Telegram"]
  T -- "Marcar pagado" --> S
  T --> P["👥 Equipo"]
```

### Vida de un cobro

```mermaid
flowchart LR
  F["Fecha de cobro"] --> R{"¿Aplica alguna regla?"}
  R -- "5 y 1 día antes" --> N["Aviso por Telegram"]
  R -- "pasó la fecha" --> V["Vencido:<br/>insiste cada día"]
  N --> Y["Ya se pagó<br/>(web o botón en Telegram)"]
  V --> Y
  Y --> H["Historial + comprobante"]
  Y --> F2["Se programa la próxima fecha"]
  H -. "error" .-> X["Corregir o anular"]
```

Las reglas de fábrica avisan a los administradores a las 08:00 (hora Bogotá). En **Notificaciones** se cambian el momento (días antes, día del cobro, vencida o resumen semanal), la hora, los destinatarios, los filtros por área o valor, el texto y las horas de silencio.

### Datos

```mermaid
erDiagram
  subscription ||--o{ payment : tiene
  payment ||--o| receipt : soporte
  subscription ||--o{ notification_log : avisos
  recipient ||--o{ notification_log : recibe
  recipient {
    text name
    text username
    text role
  }
  subscription {
    text name
    text area
    text owner
    text next_due
  }
  payment {
    text paid_on
    real amount
    text paid_by
  }
```

## Primer ingreso

Al arrancar por primera vez, si ningún administrador puede entrar todavía, se crea un administrador inicial (con la clave cifrada con scrypt). Sus credenciales las entrega quien administra el proyecto.

La app **obliga a cambiar la contraseña** en ese primer ingreso; hasta entonces no se puede ver ni modificar nada.

> [!WARNING]
> **Entre y cambie la contraseña apenas termine el despliegue.**

Después, en **Equipo**: agregue a cada persona con su usuario (o correo) y rol, abra su ficha y use **Crear invitación**. El enlace sirve una sola vez, vence en 7 días y con él la persona crea su propia contraseña.

## Despliegue en Dokploy

```mermaid
flowchart LR
  G["git push a main"] --> W["GitHub"] --> K["Dokploy<br/>construye el Dockerfile"] --> L["Contenedor<br/>+ volumen /data"] --> H["https://su-dominio"]
```

1. En Dokploy: **Create Application** → Provider **GitHub** → este repositorio, rama `main` → Build Type **Dockerfile**.
2. **Environment**: definir como mínimo `SESSION_SECRET` (texto largo y aleatorio).
3. **Advanced → Volumes**: montar un volumen persistente en `/data`. *Sin él se pierden los datos en cada despliegue.*
4. **Domains**: asignar el dominio, puerto `3000`, HTTPS con Let's Encrypt. En producción la sesión solo funciona sobre HTTPS.
5. **Deploy**, entrar con el administrador inicial y cambiar la contraseña.
6. Activar **Auto Deploy** para publicar cada `git push`.

Mantener **una sola réplica**: el planificador corre dentro de la app y SQLite no se comparte.

### Variables de entorno

| Variable | Obligatoria | Para qué |
|---|:---:|---|
| `SESSION_SECRET` | ✅ | Firma las sesiones y cifra el token del bot |
| `ADMIN_PASSWORD` | — | Clave de recuperación: se entra con ella **dejando el usuario vacío**. Use una larga o no la defina |
| `TELEGRAM_TOKEN` | — | Solo si no se pega el token desde la app |
| `ADMIN_CHAT_ID`, `ADMIN_NAME` | — | Dejan conectado el Telegram del administrador desde el arranque |
| `IMPORT_XLSX` | — | Excel que se importa solo si no hay membresías, p. ej. `/data/informe.xlsx` |
| `DB_PATH` | — | Base SQLite (en Docker ya es `/data/app.db`) |
| `PORT` | — | Puerto (por defecto `3000`) |

### Cargar sus membresías

Puede crearlas una por una, o en **Membresías → Importar Excel** subir su informe (`.xlsx`, máx. 3 MB). Antes de guardar se muestra qué se va a crear: membresías, áreas, formas de pago y personas. Lo que ya existe (misma área y nombre) no se toca, y las filas con problemas se listan con su número. La primera hoja debe tener estas columnas (hay un ejemplo en `test/fixtures/informe.xlsx`):

`Área · Herramienta / cuenta · Uso · Frecuencia · Importe / umbral · Moneda · Fecha o condición · Tipo · Método de pago · Banco / emisor · Últimos 4 dígitos · Responsable`

## Conectar Telegram

1. En Telegram, hablar con **@BotFather** → `/newbot` → copiar el token.
2. En la app: **Notificaciones → Bot de Telegram**, pegarlo. Se guarda cifrado; si cambia `SESSION_SECRET` hay que pegarlo otra vez.
3. En **Equipo**, abrir cada persona → **Conectar Telegram** y enviarle el enlace. Con **Enviar prueba** se confirma.

## Correr en local

Requiere Node 24 o superior.

```powershell
npm install
```

```powershell
copy .env.example .env
```

Complete al menos `SESSION_SECRET` y arranque:

```powershell
npm start
```

Se abre en http://localhost:3000. Las pruebas:

```powershell
npm test
```

## Seguridad

- Contraseñas con **scrypt**; token del bot cifrado con **AES-256-GCM**.
- Sesiones firmadas en cookie `HttpOnly` y `SameSite=Strict`, revocables al desactivar a la persona o cambiar su clave.
- Freno a fuerza bruta: 5 intentos fallidos por IP cada 15 minutos.
- Los permisos se validan en el servidor; los comprobantes se verifican por contenido y se entregan siempre como descarga.
- La app **no mueve dinero** ni guarda números completos de tarjeta (solo los últimos 4 dígitos).
- Los logos los pide el navegador al sitio del proveedor y, si no responde, a `icons.duckduckgo.com` (solo se envía el dominio del proveedor). Un logo subido en *Personalizar* evita ambas consultas.
- No suba al repositorio el archivo `.env`, bases de datos ni informes con datos reales.

## Respaldos

Cada día, tras enviar los avisos, se guarda una copia en `/data/backups/AAAA-MM-DD.db` y se borran las de más de 30 días. Conviene copiarlas también fuera del servidor.

## Estructura del proyecto

```text
├── src/            API, reglas de aviso, Telegram, planificador y base de datos
├── web/            Interfaz React (Vite)
├── test/           Pruebas con node:test y Excel de ejemplo
├── scripts/        Importación manual desde Excel
├── branding/       Logotipo
├── docs/img/       Capturas de este README
└── Dockerfile      Imagen de producción
```

---

<p align="center"><sub>Payments Manager · for Brands Clothing SAS · Uso interno</sub></p>
