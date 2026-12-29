-- La Fábrica · Monitor de conexión de la notebook
begin;
create table if not exists lf_private.factory_monitor (
  singleton boolean primary key default true check (singleton),
  token_hash text not null,
  last_seen timestamptz,
  is_online boolean not null default false,
  outage_started_at timestamptz,
  last_alert_sent_at timestamptz,
  last_recovery_at timestamptz,
  updated_at timestamptz not null default now()
);
revoke all on lf_private.factory_monitor from public, anon, authenticated;
insert into lf_private.factory_monitor(singleton, token_hash)
values (true, md5('6c9f95f27f8b4182a696d2f78a62653ba2c92c46f421483d870cb7423144688057a60ec32aa74db2b4396f3dd63d85f0'))
on conflict (singleton) do update set token_hash = excluded.token_hash;

create or replace function lf_private.factory_notify(
  p_kind text, p_subject text, p_heading text, p_message text, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user record;
  v_result jsonb;
  v_count integer := 0;
begin
  for v_user in
    select u.email
    from auth.users u
    join public.profiles p on p.user_id = u.id
    where p.role in ('admin', 'familia')
      and nullif(btrim(coalesce(u.email, '')), '') is not null
    order by u.email
  loop
    v_result := lf_private.email_dispatch(
      timezone('America/Argentina/Tucuman', now())::date,
      p_kind, 'monitor', v_user.email, p_subject,
      '<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#202525"><h2 style="color:#b58b45">' || p_heading || '</h2><p>' || p_message || '</p><p style="color:#68706e;font-size:13px">La Fábrica · Monitor de conexión</p></div>',
      coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('recipient', v_user.email), false
    );
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('recipients', v_count);
end $$;

create or replace function public.lf_factory_heartbeat(p_token text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_monitor lf_private.factory_monitor%rowtype;
  v_now timestamptz := now();
  v_cut_at timestamptz;
  v_duration_seconds integer;
begin
  select * into v_monitor from lf_private.factory_monitor where singleton = true for update;
  if not found or md5(coalesce(p_token, '')) <> v_monitor.token_hash then
    raise exception 'Token de monitor inválido';
  end if;

  if v_monitor.is_online and v_monitor.last_seen is not null
     and v_monitor.last_seen < v_now - interval '5 minutes' then
    v_cut_at := v_monitor.last_seen + interval '5 minutes';
    update lf_private.factory_monitor
       set is_online = false, outage_started_at = v_cut_at, updated_at = v_now
     where singleton = true;
    perform lf_private.factory_notify(
      'corte_conexion_fabrica', 'La Fábrica · Sin conexión', 'La fábrica quedó sin conexión',
      'La notebook dejó de enviar señales durante más de 5 minutos. Última señal recibida: ' ||
        to_char(v_monitor.last_seen at time zone 'America/Argentina/Tucuman', 'DD/MM/YYYY HH24:MI:SS') ||
        '. Puede tratarse de un corte de luz o de internet.',
      jsonb_build_object('last_seen', v_monitor.last_seen, 'outage_started_at', v_cut_at)
    );
    v_monitor.is_online := false;
    v_monitor.outage_started_at := v_cut_at;
  end if;

  if not v_monitor.is_online and v_monitor.outage_started_at is not null then
    v_duration_seconds := greatest(0, extract(epoch from (v_now - v_monitor.outage_started_at))::integer);
    update lf_private.factory_monitor
       set is_online = true, last_seen = v_now, last_recovery_at = v_now, updated_at = v_now
     where singleton = true;
    perform lf_private.factory_notify(
      'reconexion_fabrica', 'La Fábrica · Conexión restablecida', 'La conexión de la fábrica volvió',
      'La notebook volvió a conectarse. La interrupción duró aproximadamente ' ||
        (v_duration_seconds / 60)::text || ' minutos.',
      jsonb_build_object('recovered_at', v_now, 'outage_started_at', v_monitor.outage_started_at,
                         'duration_seconds', v_duration_seconds)
    );
    return jsonb_build_object('ok', true, 'online', true, 'recovered', true);
  end if;

  update lf_private.factory_monitor set is_online = true, last_seen = v_now, updated_at = v_now
   where singleton = true;
  return jsonb_build_object('ok', true, 'online', true, 'recovered', false);
end $$;

create or replace function public.lf_factory_status()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_monitor lf_private.factory_monitor%rowtype;
  v_age integer;
begin
  if not public.lf_is_member() then raise exception 'No autorizado'; end if;
  select * into v_monitor from lf_private.factory_monitor where singleton = true;
  if not found then
    return jsonb_build_object('online', false, 'last_seen', null, 'seconds_since', null, 'outage_started_at', null);
  end if;
  v_age := case when v_monitor.last_seen is null then null
                else greatest(0, extract(epoch from (now() - v_monitor.last_seen))::integer) end;
  return jsonb_build_object(
    'online', coalesce(v_monitor.is_online, false) and coalesce(v_age <= 300, false),
    'last_seen', v_monitor.last_seen, 'seconds_since', v_age,
    'outage_started_at', v_monitor.outage_started_at
  );
end $$;

create or replace function public.lf_factory_monitor_check()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_monitor lf_private.factory_monitor%rowtype;
  v_cut_at timestamptz;
begin
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Solo cron'; end if;
  select * into v_monitor from lf_private.factory_monitor where singleton = true for update;
  if not found or not v_monitor.is_online or v_monitor.last_seen is null
     or v_monitor.last_seen >= now() - interval '5 minutes' then
    return jsonb_build_object('ok', true, 'offline', false);
  end if;
  v_cut_at := v_monitor.last_seen + interval '5 minutes';
  update lf_private.factory_monitor
     set is_online = false, outage_started_at = v_cut_at, last_alert_sent_at = now(), updated_at = now()
   where singleton = true;
  perform lf_private.factory_notify(
    'corte_conexion_fabrica', 'La Fábrica · Sin conexión', 'La fábrica quedó sin conexión',
    'La notebook dejó de enviar señales durante más de 5 minutos. Última señal recibida: ' ||
      to_char(v_monitor.last_seen at time zone 'America/Argentina/Tucuman', 'DD/MM/YYYY HH24:MI:SS') ||
      '. Puede tratarse de un corte de luz o de internet.',
    jsonb_build_object('last_seen', v_monitor.last_seen, 'outage_started_at', v_cut_at)
  );
  return jsonb_build_object('ok', true, 'offline', true);
end $$;

revoke all on function lf_private.factory_notify(text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.lf_factory_heartbeat(text) from public;
grant execute on function public.lf_factory_heartbeat(text) to anon, authenticated;
revoke all on function public.lf_factory_status() from public, anon;
grant execute on function public.lf_factory_status() to authenticated;
revoke all on function public.lf_factory_monitor_check() from public, anon, authenticated;

do $$
declare j record;
begin
  for j in select jobid from cron.job where jobname = 'lf-factory-monitor' loop
    perform cron.unschedule(j.jobid);
  end loop;
end $$;
select cron.schedule('lf-factory-monitor', '* * * * *', $cmd$select public.lf_factory_monitor_check();$cmd$);
commit;
