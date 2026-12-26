-- Historial de producción impresa (instantáneas, sin modificar pedidos)
begin;
create table if not exists public.production_print_history (
 id uuid primary key default gen_random_uuid(),
 production_date date not null,
 printed_at timestamptz not null default now(),
 printed_by uuid references auth.users(id),
 snapshot jsonb not null
);
alter table public.production_print_history enable row level security;
revoke all on public.production_print_history from anon, authenticated;
grant select on public.production_print_history to authenticated;
drop policy if exists production_print_read on public.production_print_history;
create policy production_print_read on public.production_print_history for select to authenticated
using (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role in ('admin','familia')));
create or replace function public.lf_save_production_print(p_date date, p_ticket text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 if auth.uid() is null or not exists (select 1 from public.profiles p where p.user_id=auth.uid() and p.role in ('admin','familia')) then
  raise exception 'Sin permiso';
 end if;
 if p_date is null or p_ticket is null or length(p_ticket)>100000 then raise exception 'Ticket inválido'; end if;
 insert into public.production_print_history(production_date,printed_by,snapshot)
 values(p_date,auth.uid(),jsonb_build_object('ticket',p_ticket,'summary',lf_private.email_summary_data(p_date)))
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.lf_save_production_print(date,text) from public, anon;
grant execute on function public.lf_save_production_print(date,text) to authenticated;
commit;
