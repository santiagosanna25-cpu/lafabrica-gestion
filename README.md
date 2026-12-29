# La Fábrica · Pedidos y Gestión

App web para **La Fábrica (Familia Sanna)**: toma de pedidos al estilo de `lafabricapedidos` (catálogo con fotos, sabores, carrito, WhatsApp e impresión térmica 80 mm) integrada con la gestión de `lafabrica-gestion` (clientes, pedidos guardados, producción, leche, historial de ventas, catálogo y usuarios).

- **Sin build ni dependencias locales**: HTML + CSS + JavaScript estáticos. Se puede abrir desde cualquier hosting estático (GitHub Pages, Netlify, etc.).
- **Sitio publicado**: https://santiagosanna25-cpu.github.io/lafabrica-gestion/
- **Repositorio**: https://github.com/santiagosanna25-cpu/lafabrica-gestion (público, rama `main`, GitHub Pages desde la raíz).
- **Backend**: Supabase (`La fabrica gestion`, proyecto `clwqnrhupatfgullmzwv`).
- **Estado de fábrica**: la notebook de impresión informa su conexión a Supabase; el indicador aparece solo en esta app interna. Si no hay señal por 5 minutos, se avisa por correo a todos los perfiles habilitados.
- **Seguridad**: la app usa solo la `publishable key` pública; el acceso lo controlan las políticas RLS y los roles (`admin` / `familia`). Nunca se expone la `service_role`.

## Cómo se usa

### Acceso
- Se entra con **enlace mágico** (magic link) al correo invitado. No hay contraseñas.
- Roles:
  - **Admin** (`santiagosanna25@gmail.com`): todo, incluidas las pestañas **Catálogo** y **Admin** (usuarios y correo del resumen diario).
  - **Familia** (`carlossanna18@gmail.com`): Pedidos, Guardados, Producción, Clientes, Historial y Leche.

### Pestañas
| Pestaña | Qué hace |
| --- | --- |
| **Pedidos** | Catálogo con fotos, buscador, filtros por categoría, steppers ±, +10, kg, hoja de sabores, carrito con precio editable, notas, cliente existente/nuevo, **Guardar pedido**, **WhatsApp**, **Copiar**, **Imprimir ticket** (80 mm), **Pegar pedido** de WhatsApp y **Pegar e imprimir**. |
| **Guardados** | Pedidos guardados con filtros por estado, búsqueda, cambio de estado, edición (vuelve al carrito conservando número de pedido), WhatsApp, ticket y eliminar. |
| **Producción** | Calculadora por fecha (tachos × 15 quesos chicos, chicos/medianos/grandes/barras por sabor), notas del día, guardado por fecha, elaboraciones extra (yogur, dulces, etc.) desde el botón "Agregar elaboración extra" en Producción cargada, checklist "Hecho", impresión y comparación contra pedidos pendientes. |
| **Clientes** | Alta, edición, activar/desactivar y eliminar clientes (solo admin elimina). |
| **Historial** | Búsqueda de pedidos por fecha/cliente/estado y **reporte de ventas** de pedidos entregados por rango de fechas, cliente y producto. |
| **Catálogo** (admin) | Alta/edición/ocultar de productos (precio, unidad, categoría, sabores, imagen), categorías y sabores. |
| **Leche** | Registro diario de litros por tambo con foto opcional del remito (bucket privado), totales del día por tambo, consulta por fecha, ver remito y agregar tambos. |
| **Admin** (admin) | Lista de usuarios y alta/baja de acceso como `familia`. Tarjeta **Correo automático**: configuración del resumen diario (proveedor, remitente, destinatario, clave API guardada en Vault), activación, envío de prueba, envío manual del resumen de hoy y últimos envíos con su estado. |

### Impresión
- **Ticket de pedido** y **producción**: `window.print()` con hoja de estilos `@media print` a 80 mm (impresora térmica configurada como predeterminada).
- **Producción impresa**: incluye tachos, totales, SOBRAN/FALTAN y nota; las elaboraciones manuales ya marcadas como "Hecho" no se imprimen.

## Correo automático del resumen diario

Todos los días (hora Argentina, UTC-3) el backend manda solo el correo a **charlisanna131271@gmail.com**:

- **11:00** → *La Fábrica · Resumen del día*: tachos, nota del día, quesos chicos/medianos/grandes/barras por sabor (en orden canónico), otras elaboraciones y litros buscados por tambo con su total. Solo se envía si para esa fecha hay producción guardada o litros cargados en la app (**Leche**); si no hay datos, no se manda y queda registrado como "Omitido".
- **12:00** → *La Fábrica · No se envió el resumen del día*: aviso al mismo correo si a las 11:00 no había datos, si el envío falló o si no se confirmó la entrega. Hay un solo aviso por día y no se manda si el resumen ya salió bien.

Funciona con `pg_cron` + `pg_net` dentro de Supabase (no hay servidores ni claves en el frontend) y el proveedor de correo es **Brevo** (recomendado) o **Resend**. La clave API se guarda cifrada en **Supabase Vault** y la app solo muestra si está cargada y sus últimos 4 caracteres.

### Cómo activarlo (una sola vez)

1. Crear una cuenta gratuita en [Brevo](https://www.brevo.com/) (o en [Resend](https://resend.com/)).
2. En Brevo: **Senders, Domains & Dedicated IPs → Senders → Add a sender** y verificar el Gmail que va a figurar como remitente (Brevo manda un mail con un enlace de confirmación; no hace falta tocar DNS). En Resend: sin dominio propio solo se puede usar `onboarding@resend.dev` y solo entrega al correo dueño de la cuenta.
3. En Brevo: **SMTP & API → API Keys → Generate a new key**, eligiendo el permiso de envío de emails transaccionales. Copiar la clave (`xkeysib-...`). En Resend: **API Keys → Create API Key** (`re_...`).
4. En la app, entrar como admin → pestaña **Admin** → tarjeta **Correo automático**:
   - Proveedor: Brevo (o Resend).
   - Nombre del remitente: `La Fábrica`.
   - Correo de papá y aviso de las 12: el mismo `charlisanna131271@gmail.com` (se pueden cambiar).
   - Correo remitente: el Gmail verificado en el paso 2.
   - Clave API: pegar la clave del paso 3.
   - Tildar **Activar el envío automático** y **Guardar configuración**. El estado pasa a **Activo**.
5. Probar con **Enviar prueba a mi correo** (va al correo del admin logueado, con asunto `[Prueba] ...`) y revisar **Últimos envíos**: primero queda "Enviando…" y a los segundos "Enviado" o "Error" con el detalle del proveedor. **Enviar resumen de hoy** manda el resumen real a papá en el momento (útil para probar sin esperar las 11:00; requiere datos cargados hoy).

> La clave API nunca se muestra ni se guarda en el navegador: viaja una sola vez al guardar y queda en Vault. Para cambiarla, pegar la nueva en el campo (vacío = conserva la actual).

## Correr localmente

Requisitos: Python (o cualquier servidor estático). No hace falta Node.

```powershell
cd "C:\Users\santi\OneDrive\Documents\la fabrica gestion"
python -m http.server 8000 --bind 127.0.0.1
```

Abrir `http://127.0.0.1:8000/index.html` (ese origen ya está autorizado en Supabase Auth para los redirects del magic link).

> Para probar el login sin esperar el correo se puede generar un magic link con la Admin API de Supabase (requiere la clave secreta, solo para pruebas) o pedir el enlace normal desde la pantalla de ingreso.

## Configuración

Todo lo editable a mano está en `assets/js/config.js`:

```js
window.LF_CONFIG = {
    SUPABASE_URL: 'https://clwqnrhupatfgullmzwv.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_...', // pública, protegida por RLS
    WHATSAPP_NUMBER: '5493816062471',               // número que recibe los pedidos
    IMG_BASE: 'assets/img/'
};
```

El número de WhatsApp también puede guardarse en la tabla `settings` (`key = 'whatsapp'`).

### Supabase Auth (magic link)
En **Authentication → URL Configuration**:

- `Site URL`: `https://santiagosanna25-cpu.github.io/lafabrica-gestion/` (ya configurada).
- `Redirect URLs` (allow list): debe incluir el origen desde donde se abre la app; hoy tiene:
  - `https://santiagosanna25-cpu.github.io/*` y las URLs exactas de `lafabrica-gestion`
  - `http://localhost:8000/**`, `http://127.0.0.1:8000/**` (y variantes con `index.html`) para pruebas locales
  - `http://localhost:8080/**`, `http://127.0.0.1:8080/**`

La app pide el enlace con `emailRedirectTo = origin + pathname`, así que el origen completo tiene que estar permitido.

## Publicar en GitHub Pages

Ya está publicado con **Settings → Pages → Deploy from a branch → main / (root)**. Para actualizar la app basta con `git push` a `main` (GitHub Pages redeploya solo en ~1 minuto). Los paths son relativos, así que funciona en cualquier subcarpeta.

Para recrearlo desde cero: crear un repo, subir el proyecto a `main`, activar Pages desde la raíz y agregar `https://santiagosanna25-cpu.github.io/*` a las Redirect URLs de Supabase Auth.

> GitHub Pages en repos privados requiere plan pago; en cuenta gratuita el repo debe ser público (el código y la publishable key son públicos; los datos siguen protegidos por RLS).

## Estructura

```
index.html                 Pantalla de login + app completa (vistas, hojas, carrito, impresión)
assets/css/styles.css      Tema oscuro/dorado, responsive y estilos de impresión 80 mm
assets/js/config.js        URL y publishable key de Supabase, WhatsApp, base de imágenes
assets/js/app.js           Lógica de la app (Supabase, POS, pedidos, producción, leche, etc.)
assets/img/                Logo y fotos de los 24 productos
supabase/                  Migraciones aplicadas y backup previo a la migración de catálogo
```

## Base de datos (resumen)

Proyecto Supabase `clwqnrhupatfgullmzwv`. El detalle está en [`supabase/README.md`](supabase/README.md).

- Tablas: `profiles`, `settings`, `categories`, `products`, `flavors` (+ `product_flavors`), `customers`, `orders`, `order_items`, `production_days`, `production_items`, `dairies`, `milk_collection_entries`, `activity_log`, `email_summary_log`.
- Los pedidos se escriben solo mediante RPC (`lf_save_order`, `lf_set_order_status`); `orders` y `order_items` son de solo lectura para usuarios autenticados.
- Bucket privado `milk-remittances` para fotos de remitos (se leen con URLs firmadas).
- Migraciones locales aplicadas: `supabase/07_catalogo_real.sql` (catálogo real de 24 productos, 4 categorías, 10 sabores, columna `image`), `supabase/08_funciones_pedidos.sql` (precio especial e ítems libres en pedidos, `source` en producción) y `supabase/09_correo_resumen.sql` (correo automático del resumen diario con `pg_cron`, `pg_net`, Vault y bitácora `email_summary_log`).
- El correo automático está programado y el código aplicado; el envío real queda activo cuando el admin carga en la tarjeta **Correo automático** el remitente verificado y la clave API del proveedor (ver arriba).

## Notas de mantenimiento

- Si se cambia un producto en **Catálogo**, los pedidos viejos no se tocan (guardan su propio precio/nombre).
- En **Producción**, al volver a guardar se recalculan las elaboraciones de la calculadora; las manuales se conservan y los "Hecho" de la calculadora se mantienen si la cantidad no cambió.
- La comparación de producción contra pedidos cuenta pedidos en estado `pendiente`, `confirmado` o `en_preparacion` sin fecha de entrega o con fecha hasta el día consultado.
- `supabase/backup_inicial.json` es el respaldo de los datos previos a la migración del catálogo (no contiene secretos).
- Rotar las claves que se hayan compartido durante pruebas (Management API token / secret key) y no commitear archivos `.env` ni claves secretas.
