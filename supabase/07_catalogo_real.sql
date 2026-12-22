-- LA FÁBRICA · Catálogo real (el de la app de pedidos) + columna image
-- No toca clientes, pedidos ni configuración existente.
begin;

alter table public.products add column if not exists image text;

-- Categorías en el orden que usa la app de pedidos.
insert into public.categories(name, sort, active) values
  ('Quesos', 1, true),
  ('Quesillos', 2, true),
  ('Dulces', 3, true),
  ('Salames', 4, true)
on conflict (name) do update set sort = excluded.sort, active = true;

-- Borra solo productos/categorías viejos que no tengan movimientos asociados.
delete from public.products p
where not exists (select 1 from public.order_items i where i.product_id = p.id)
  and not exists (select 1 from public.production_items i where i.product_id = p.id);

delete from public.categories c
where c.name not in ('Quesos', 'Quesillos', 'Dulces', 'Salames')
  and not exists (select 1 from public.products p where p.category_id = c.id);

-- Nombres de sabores unificados con la app de pedidos.
update public.flavors set name = 'Chimichurri'
where name = 'Chimi' and not exists (select 1 from public.flavors where name = 'Chimichurri');
update public.flavors set name = 'Pimienta negra'
where name = 'Pimienta' and not exists (select 1 from public.flavors where name = 'Pimienta negra');

insert into public.flavors(name) values
  ('Natural'), ('Orégano'), ('Ají'), ('Chimichurri'), ('Provenzal'),
  ('Albahaca'), ('Pesto'), ('Locoto'), ('Pimienta negra'), ('Venezolano')
on conflict (name) do update set active = true;

-- Catálogo real de La Fábrica (24 productos).
insert into public.products(name, category_id, price, unit, has_flavors, active, image)
select v.name, c.id, v.price, v.unit, v.has_flavors, true, v.image
from (values
  ('Criollitos', 'Quesos', 4900::numeric, 'unidad', true, 'criollitos.jpg'),
  ('Criollitos al vacío', 'Quesos', 5200, 'unidad', true, 'vacio.jpg'),
  ('Queso Criollo Grande', 'Quesos', 8700, 'unidad', true, 'criollo.jpg'),
  ('Criollo Grande Envasado', 'Quesos', 8900, 'unidad', true, 'grande.jpg'),
  ('Criollos medianos', 'Quesos', 5800, 'unidad', true, 'criollos.jpg'),
  ('Queso cáscara roja', 'Quesos', 8500, 'unidad', false, 'cascararoja.jpg'),
  ('Holanda', 'Quesos', 8500, 'unidad', false, 'holanda.jpg'),
  ('Queso semiduro', 'Quesos', 9000, 'unidad', false, 'semiduro.jpg'),
  ('Queso criollo en barra', 'Quesos', 11000, 'kg', true, 'barra.jpg'),
  ('Quesillos x10', 'Quesillos', 20000, 'unidad', false, 'quesillos10.jpg'),
  ('Quesillo tradicional', 'Quesillos', 3700, 'unidad', false, 'quesillo.jpg'),
  ('Caciocavallo', 'Quesillos', 10000, 'unidad', false, 'caciocavallo.jpg'),
  ('Provoleta', 'Quesillos', 5500, 'unidad', false, 'provoleta.jpg'),
  ('Rollitos de quesillo', 'Quesillos', 2250, 'unidad', false, 'rollitos.jpg'),
  ('Rollitos x5', 'Quesillos', 11250, 'unidad', false, 'rollitos5.jpg'),
  ('Quesillos postre', 'Quesillos', 20000, 'unidad', false, 'quesillos-postre.jpg'),
  ('Dulce de leche', 'Dulces', 4500, 'unidad', false, 'dulce.jpg'),
  ('Dulce de chayote', 'Dulces', 4500, 'unidad', false, 'chayote.jpg'),
  ('Higos en almíbar', 'Dulces', 4500, 'unidad', false, 'higos.jpg'),
  ('Mini mortadela', 'Salames', 6800, 'unidad', false, 'mortadela.jpg'),
  ('Chacarero bastón', 'Salames', 7200, 'unidad', false, 'chacarero.jpg'),
  ('Salamines picado fino', 'Salames', 4500, 'unidad', false, 'salamin.jpg'),
  ('Salame criollo bastón', 'Salames', 7500, 'unidad', false, 'salame.jpg'),
  ('Salames por kilo', 'Salames', 17500, 'kg', false, 'chacarero.jpg')
) as v(name, cat, price, unit, has_flavors, image)
join public.categories c on c.name = v.cat
on conflict (name) do update
  set category_id = excluded.category_id,
      price = excluded.price,
      unit = excluded.unit,
      has_flavors = excluded.has_flavors,
      image = excluded.image,
      active = true;

insert into public.settings(key, value)
values ('whatsapp', '"5493816062471"'::jsonb)
on conflict (key) do nothing;

commit;
