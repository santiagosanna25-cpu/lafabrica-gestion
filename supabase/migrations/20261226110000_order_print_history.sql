-- La Fábrica · Historial de cada impresión de pedidos
begin;

create table if not exists public.order_print_history (
    id uuid primary key default gen_random_uuid(),
    order_id uuid,
    order_number bigint not null,
    printed_at timestamptz not null default now(),
    printed_by uuid,
    snapshot jsonb not null
);

alter table public.order_print_history enable row level security;
drop policy if exists order_print_history_read_family on public.order_print_history;
create policy order_print_history_read_family
on public.order_print_history for select to authenticated
using (exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.role in ('admin','familia')
));
grant select on public.order_print_history to authenticated;

create or replace function public.lf_save_order_print(p_order_id uuid, p_ticket text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_id uuid;
    v_order public.orders%rowtype;
begin
    if auth.uid() is null or not exists (
        select 1 from public.profiles p
        where p.user_id = auth.uid() and p.role in ('admin','familia')
    ) then raise exception 'Sin permiso'; end if;
    if p_order_id is null or p_ticket is null or length(p_ticket) > 100000 then
        raise exception 'Impresión inválida';
    end if;
    select * into v_order from public.orders where id = p_order_id;
    if not found then raise exception 'El pedido no existe'; end if;
    insert into public.order_print_history(order_id, order_number, printed_by, snapshot)
    values (
        v_order.id, v_order.order_number, auth.uid(),
        jsonb_build_object(
            'ticket', p_ticket,
            'order', to_jsonb(v_order),
            'items', (select coalesce(jsonb_agg(to_jsonb(oi) order by oi.product_name), '[]'::jsonb)
                      from public.order_items oi where oi.order_id = v_order.id)
        )
    ) returning id into v_id;
    return v_id;
end
$function$;

revoke all on function public.lf_save_order_print(uuid,text) from public, anon;
grant execute on function public.lf_save_order_print(uuid,text) to authenticated;
commit;
