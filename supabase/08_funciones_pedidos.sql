-- LA FÁBRICA · Ajustes para la app de pedidos y gestión
-- 1) lf_save_order acepta precio especial por ítem y productos libres (pedidos pegados de WhatsApp).
-- 2) production_items guarda el origen de cada elaboración (calculadora o manual).
begin;

alter table public.production_items
  add column if not exists source text not null default 'manual';

create or replace function public.lf_save_order(
  p_id uuid,
  p_request_id uuid,
  p_customer_id uuid,
  p_items jsonb,
  p_notes text default null,
  p_delivery_date date default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
  v_name text;
  v_status text;
  it jsonb;
  pr record;
  q numeric;
  pu numeric;
  v_flavor text;
  v_total numeric := 0;
  v_prod_id uuid;
  v_prod_name text;
  v_cat text;
begin
  if not public.lf_is_member() then
    raise exception 'Sin permiso';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;

  select name into v_name
    from public.customers
   where id = p_customer_id and active = true;
  if not found then
    raise exception 'Cliente inexistente o inactivo';
  end if;

  if v_id is null then
    if p_request_id is null then
      raise exception 'Falta request_id';
    end if;
    insert into public.orders(request_id, customer_id, customer_name, status, notes, delivery_date, total, created_by)
    values (p_request_id, p_customer_id, v_name, 'pendiente', nullif(btrim(p_notes), ''), p_delivery_date, 0, auth.uid())
    on conflict (request_id) do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.orders where request_id = p_request_id;
      return v_id;
    end if;
  else
    select status into v_status from public.orders where id = v_id for update;
    if not found then
      raise exception 'Pedido inexistente';
    end if;
    if v_status in ('entregado', 'cancelado') and not public.lf_is_admin() then
      raise exception 'Solo el administrador puede editar este pedido';
    end if;
    update public.orders
       set customer_id = p_customer_id,
           customer_name = v_name,
           notes = nullif(btrim(p_notes), ''),
           delivery_date = p_delivery_date,
           updated_at = now()
     where id = v_id;
    delete from public.order_items where order_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    q := nullif(it ->> 'quantity', '')::numeric;
    if q is null or q <= 0 then
      raise exception 'Cantidad inválida';
    end if;

    v_prod_id := nullif(it ->> 'product_id', '')::uuid;
    v_flavor := nullif(btrim(coalesce(it ->> 'flavor', '')), '');
    pu := nullif(it ->> 'unit_price', '')::numeric;

    if v_prod_id is not null then
      select p.id, p.name, p.price, p.has_flavors, p.active, c.name as category
        into pr
        from public.products p
        join public.categories c on c.id = p.category_id
       where p.id = v_prod_id;
      if not found then
        raise exception 'Producto inexistente';
      end if;
      if not pr.active then
        raise exception 'Producto inactivo: %', pr.name;
      end if;
      if pu is null then
        pu := pr.price;
      end if;
      if pu is null or pu < 0 then
        raise exception 'Falta configurar el precio de %', pr.name;
      end if;
      if not pr.has_flavors then
        v_flavor := null;
      end if;
      if v_flavor is not null and not exists (
        select 1 from public.flavors where name = v_flavor and active = true
      ) then
        raise exception 'Sabor inexistente o inactivo: %', v_flavor;
      end if;
      v_prod_name := pr.name;
      v_cat := pr.category;
    else
      -- Ítem libre: se usa para pedidos viejos pegados de WhatsApp.
      v_prod_name := nullif(btrim(coalesce(it ->> 'product_name', '')), '');
      if v_prod_name is null then
        raise exception 'Producto sin identificar';
      end if;
      if pu is null or pu < 0 then
        raise exception 'Falta el precio de %', v_prod_name;
      end if;
      v_cat := nullif(btrim(coalesce(it ->> 'category', '')), '');
    end if;

    insert into public.order_items(order_id, product_id, product_name, category, flavor, quantity, unit_price, subtotal)
    values (v_id, v_prod_id, v_prod_name, v_cat, v_flavor, q, pu, round(q * pu, 2));
    v_total := v_total + round(q * pu, 2);
  end loop;

  update public.orders set total = v_total, updated_at = now() where id = v_id;
  return v_id;
end
$$;

revoke execute on function public.lf_save_order(uuid, uuid, uuid, jsonb, text, date) from public, anon;
grant execute on function public.lf_save_order(uuid, uuid, uuid, jsonb, text, date) to authenticated;

commit;
