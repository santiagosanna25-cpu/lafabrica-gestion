# Supabase · La Fábrica

Proyecto: `La fabrica gestion` (`clwqnrhupatfgullmzwv`) · región según el proyecto original.
No hay Supabase CLI instalada en la máquina; el SQL se aplicó con la Management API (`POST /v1/projects/{ref}/database/query`). Los archivos de esta carpeta quedan como respaldo/documentación de lo aplicado.

## Migraciones aplicadas en esta etapa

| Archivo | Qué hace |
| --- | --- |
| `07_catalogo_real.sql` | Agrega `products.image`; deja 4 categorías (`Quesos`, `Quesillos`, `Dulces`, `Salames`), unifica sabores (`Chimichurri`, `Pimienta negra`) y carga el catálogo real de 24 productos con precios, unidad, sabores e imagen. Borra productos/categorías viejos sin movimientos. |
| `08_funciones_pedidos.sql` | Agrega `production_items.source` (`calculadora` / `manual`) y actualiza `lf_save_order` para aceptar precio especial por ítem y productos libres (`product_id` nulo, con nombre y categoría) provenientes de pedidos pegados de WhatsApp. |

`backup_inicial.json` es el respaldo tomado antes de aplicar `07` (categorías, productos y sabores anteriores, clientes, tambos, perfiles y `activity_log`).

### Consultas útiles de verificación

```sql
-- Catálogo
select c.name as categoria, p.name, p.price, p.unit, p.has_flavors, p.active, p.image
from public.products p join public.categories c on c.id = p.category_id
order by c.sort, p.name;

-- Secuencia de números de pedido (empezó en 1 tras limpiar las pruebas)
select last_value, is_called from public.lf_order_number_seq;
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
