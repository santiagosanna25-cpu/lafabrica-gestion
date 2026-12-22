# Supabase · La Fábrica

Proyecto: `La fabrica gestion` (`clwqnrhupatfgullmzwv`) · región según el proyecto original.
No hay Supabase CLI instalada en la máquina; el SQL se aplicó con la Management API (`POST /v1/projects/{ref}/database/query`). Los archivos de esta carpeta quedan como respaldo/documentación de lo aplicado.

## Migraciones aplicadas en esta etapa

| Archivo | Qué hace |
| --- | --- |
| `07_catalogo_real.sql` | Agrega `products.image`; deja 4 categorías (`Quesos`, `Quesillos`, `Dulces`, `Salames`), unifica sabores (`Chimichurri`, `Pimienta negra`) y carga el catálogo real de 24 productos con precios, unidad, sabores e imagen. Borra productos/categorías viejos sin movimientos. |
| `08_funciones_pedidos.sql` | Agrega `production_items.source` (`calculadora` / `manual`) y actualiza `lf_save_order` para aceptar precio especial por ítem y productos libres (`product_id` nulo, con nombre y categoría) provenientes de pedidos pegados de WhatsApp. |
| `09_correo_resumen.sql` | Correo automático del resumen diario (11:00) y aviso si no salió (12:00) a papá. Habilita `pg_cron` y `pg_net`, crea el esquema privado `lf_private` (configuración del correo), la bitácora pública `email_summary_log`, las funciones de armado/envío HTML, los RPC del panel Admin y los 3 jobs de cron. La clave API vive en Vault (`lf_email_api_key`). |

`backup_inicial.json` es el respaldo tomado antes de aplicar `07` (categorías, productos y sabores anteriores, clientes, tambos, perfiles y `activity_log`).

### Consultas útiles de verificación

```sql
-- Catálogo
select c.name as categoria, p.name, p.price, p.unit, p.has_flavors, p.active, p.image
from public.products p join public.categories c on c.id = p.category_id
order by c.sort, p.name;

-- Secuencia de números de pedido (empezó en 1 tras limpiar las pruebas)
select last_value, is_called from public.lf_order_number_seq;

-- Correo del resumen diario: jobs, configuración (sin la clave), bitácora y respuestas de pg_net
select jobid, jobname, schedule, active, command from cron.job order by jobid;
select * from lf_private.email_config;
select summary_date, kind, origin, recipient, status, http_status, left(error, 120) as error, created_at, sent_at
from public.email_summary_log order by created_at desc limit 20;
select id, status_code, left(content, 200) as content, timed_out, error_msg, created
from net._http_response order by id desc limit 10;
select name, description, created_at from vault.secrets;  -- sin valores; la clave se lee solo desde lf_private
```

## Modelo de datos

- **`profiles`**: `user_id` (FK a `auth.users`), `role` (`admin` / `familia`). Alta/baja de acceso vía RPC `lf_set_role` (solo admin). `lf_list_users()` lista correos y roles.
- **`categories`**: `name`, `sort`, `active`.
- **`products`**: `name`, `category_id`, `price`, `unit` (`unidad`, `kg`, …), `has_flavors`, `active`, `image` (archivo dentro de `assets/img/`).
- **`flavors`** / **`product_flavors`**: sabores activos y su relación con productos. Orden visual: Natural, Orégano, Ají, Chimichurri, Provenzal, Albahaca, Pesto, Locoto, Pimienta negra, Venezolano.
- **`customers`**: `name`, `phone`, `address`, `notes`, `active`. La app autocompleta por nombre/teléfono y crea el cliente si no existe (`Consumidor final` si se guarda sin cliente).
- **`orders`** / **`order_items`**: pedidos con `order_number` (trigger `lf_order_number` con secuencia `lf_order_number_seq`), `status` (`pendiente`, `confirmado`, `en_preparacion`, `listo`, `entregado`, `cancelado`), `total`, `request_id` (idempotencia), `delivery_date`. Ítems con `product_name`, `category`, `flavor`, `quantity`, `unit_price`, `subtotal`; admiten `product_id` nulo para ítems libres.
- **`production_days`** / **`production_items`**: un día por fecha (`production_date` único). `notes` guarda `Tachos: N` en la primera línea y la nota del usuario debajo. Los ítems de calculadora usan `source = 'calculadora'`, categoría `Quesos` y los nombres `Criollitos`, `Criollos medianos`, `Queso Criollo Grande`, `Queso criollo en barra`; los extras usan `source = 'manual'`.
- **`dairies`** / **`milk_collection_entries`**: tambos y litros buscados por fecha (`liters`, `notes`, `receipt_path`, `recorded_at`). El remito se guarda en el bucket privado `milk-remittances` con path `{user_id}/{uuid}.{ext}`.
- **`settings`**: clave/valor (por ejemplo `whatsapp`).
- **`activity_log`**: auditoría de cambios (trigger `lf_log`).
- **`email_summary_log`** (solo `SELECT` para admin vía RLS): bitácora de cada envío del correo. `summary_date`, `kind` (`resumen` / `aviso`), `origin` (`cron` / `manual` / `prueba`), `recipient`, `subject`, `status` (`pendiente` → `enviado` / `error`, u `omitido` si a las 11:00 no había datos), `provider`, `request_id` (id de `pg_net`), `provider_message_id`, `http_status`, `error`, `payload` (datos que se enviaron) y `created_at` / `sent_at`. Índices únicos parciales garantizan un solo resumen automático por día y un solo aviso por día.
- **`lf_private.email_config`** (esquema `lf_private` revocado de `public`, `anon` y `authenticated`): fila única con `enabled`, `provider` (`brevo` / `resend`), `to_email` y `alert_email` (por defecto `charlisanna131271@gmail.com`), `from_email`, `from_name`, `reply_to`, `updated_at`. La clave API no está en la tabla: se guarda en **Vault** con el nombre `lf_email_api_key`.

## Funciones RPC (`security definer`)

| Función | Uso |
| --- | --- |
| `lf_save_order(p_id, p_request_id, p_customer_id, p_items, p_notes, p_delivery_date)` | Crea o edita un pedido con sus ítems y recalcula el total. Requiere ser miembro. |
| `lf_set_order_status(p_id, p_status)` | Cambia el estado de un pedido. |
| `lf_set_role(p_user, p_role)` | Da acceso `familia` o lo quita (`null`). Solo admin. |
| `lf_list_users()` | Lista usuarios con rol. Solo admin. |
| `lf_sales_report(p_from, p_to, p_customer, p_product)` | Reporte de ventas de pedidos entregados agrupado por categoría/producto/sabor. |
| `lf_production_vs_orders(p_date)` | Compara producción del día contra pedidos en `pendiente`/`confirmado`/`en_preparacion` sin fecha de entrega o con `delivery_date <= p_date`; devuelve `pedido`, `a_producir`, `diferencia`. |
| `lf_dashboard()` | Resumen general (heredado de la app de gestión). |
| `lf_email_config_get()` | Devuelve la configuración del correo (sin la clave; solo `has_api_key` y los últimos 4 caracteres). Solo admin. |
| `lf_email_config_set(p_provider, p_to_email, p_alert_email, p_from_email, p_from_name, p_enabled, p_api_key, p_reply_to)` | Guarda la configuración; si `p_api_key` viene con valor, crea o actualiza el secreto `lf_email_api_key` en Vault (vacío = conserva el actual). Si se activa, exige remitente y clave. Solo admin. |
| `lf_email_send_test(p_to_email default null)` | Manda una prueba con asunto `[Prueba] ...` al correo indicado o, si es `null`, al correo del admin logueado. Funciona aunque el envío automático esté desactivado. Solo admin. |
| `lf_email_send_summary_now()` | Manda al destinatario el resumen de hoy (si hay producción o litros cargados). Funciona aunque el envío automático esté desactivado. Solo admin. |
| `lf_email_logs(p_limit default 12)` | Sincroniza las respuestas pendientes de `pg_net` y devuelve los últimos envíos de `email_summary_log`. Solo admin. |
| `lf_email_cron_sync()` / `lf_email_cron_summary()` / `lf_email_cron_alert()` | Funciones que ejecuta `pg_cron` (no tienen `EXECUTE` para `anon`/`authenticated`; solo corren como `postgres`). |

### Correo automático (migración 09)

- **Horarios** (Argentina es UTC-3 todo el año; `pg_cron` corre en UTC):
  - `lf-email-summary` → `0 14 * * *` (11:00 ART): si `enabled = true`, arma el resumen del día con `lf_private.email_summary_data()`. Si no hay `production_days` para la fecha ni litros en `milk_collection_entries`, registra `omitido` y no envía; si hay datos, encola el envío con `pg_net` y queda `pendiente` con su `request_id`.
  - `lf-email-alert` → `0 15 * * *` (12:00 ART): primero sincroniza respuestas; si el resumen automático de hoy no está `enviado` (no existió, quedó `omitido`, `error`, o sigue `pendiente`), manda el aviso a `alert_email` explicando el motivo. No repite si ya hay aviso ese día.
  - `lf-email-sync` → `* * * * *` (cada minuto): pasa a `enviado` (con `provider_message_id` y `http_status`) o `error` los envíos `pendiente` según `net._http_response`; si no hay respuesta en 5 minutos, lo marca `error`. El panel Admin también sincroniza al consultar los logs.
- **Proveedores**: `lf_private.email_provider_send()` hace `POST` a `https://api.brevo.com/v3/smtp/email` (header `api-key`) o `https://api.resend.com/emails` (header `Authorization: Bearer`). El remitente debe estar verificado en el proveedor (en Brevo un Gmail verificado por enlace; en Resend sin dominio propio solo `onboarding@resend.dev` y solo entrega al dueño de la cuenta).
- **Contenido del resumen**: tachos (y cuántos quesos chicos rinden), nota del día (todo `notes` menos la línea `Tachos: N`), tablas por grupo de la calculadora (`Criollitos`, `Criollos medianos`, `Queso Criollo Grande`, `Queso criollo en barra`) con los sabores en orden canónico, "Otras elaboraciones" agrupadas de `production_items` con `source = 'manual'`, y litros por tambo (agrupados por tambo, orden alfabético) con total del día. Formato argentino (`1.234,5`).
- **Seguridad**: `lf_private` y todas sus funciones están revocadas de `public`/`anon`/`authenticated`; `email_summary_log` solo tiene `SELECT` con política `lf_is_admin()` y la escriben funciones `security definer`; la clave API solo es legible por `postgres`/`service_role` a través de `vault.decrypted_secrets`. Las funciones de cron validan `session_user in ('postgres','supabase_admin')`. Las funciones de `net` pertenecen a `supabase_admin` (el `REVOKE` de la migración no puede cambiarlas desde `postgres`), pero el esquema `net` no está expuesto en la API de PostgREST y solo las usan las funciones `security definer` de `lf_private`.
- **Estado actual**: los jobs están creados, `enabled = false` y sin clave cargada; el envío real se activa desde **Admin → Correo automático** cuando el admin carga el remitente verificado y la clave API del proveedor.

## Seguridad (RLS)

- Todas las tablas públicas tienen RLS. Lectura general: `lf_is_member()` (perfil `admin` o `familia`).
- Escrituras de catálogo (`categories`, `products`, `flavors`, `product_flavors`), `settings` y borrado de `customers` / `dairies`: solo `lf_is_admin()`.
- `orders` y `order_items`: solo `SELECT` para autenticados; las escrituras pasan por `lf_save_order` / `lf_set_order_status`.
- `production_days`, `production_items`, `customers` (alta/edición), `dairies`, `milk_collection_entries`: permitidas a miembros (`lf_is_member()`).
- Bucket `milk-remittances`: privado (10 MB por archivo); el acceso a objetos se hace con URLs firmadas temporales.
- La app usa únicamente la `publishable key`; la `service_role`/secret nunca va en el frontend.

### Auth

- Magic link habilitado (`signInWithOtp`), redirect = `origin + pathname`, con `uri_allow_list` que incluye GitHub Pages (`https://santiagosanna25-cpu.github.io/*`) y `localhost`/`127.0.0.1:8000`.
- Usuarios actuales: `santiagosanna25@gmail.com` (admin) y `carlossanna18@gmail.com` (familia).

## Cómo aplicar cambios de SQL

Con la Management API (token personal de Supabase, nunca en el repo):

```python
import json, os, urllib.request
tok = os.environ["SUPABASE_ACCESS_TOKEN"]
ref = "clwqnrhupatfgullmzwv"
sql = open("supabase/mi_migracion.sql", encoding="utf-8").read()
req = urllib.request.Request(
    f"https://api.supabase.com/v1/projects/{ref}/database/query",
    data=json.dumps({"query": sql}).encode(),
    headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"},
)
print(urllib.request.urlopen(req, timeout=60).read().decode())
```

O pegando el contenido en **SQL Editor** del dashboard.
