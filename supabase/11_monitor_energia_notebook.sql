-- La Fábrica · Reporte de alimentación de la notebook
-- La notebook envía power_source, battery_percent, battery_present y battery_charging
-- en cada heartbeat. La información se consulta desde el panel interno.
alter table lf_private.factory_monitor
  add column if not exists power_source text,
  add column if not exists battery_percent integer,
  add column if not exists battery_present boolean,
  add column if not exists battery_charging boolean;

drop function if exists public.lf_factory_heartbeat(text);
create function public.lf_factory_heartbeat(p_token text, p_power jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_monitor lf_private.factory_monitor%rowtype;
  v_now timestamptz := now();
  v_cut_at timestamptz;
  v_duration_seconds integer;
  v_percent integer;
  v_present boolean;
  v_charging boolean;
  v_source text;
begin
  select * into v_monitor from lf_private.factory_monitor where singleton = true for update;
  if not found or md5(coalesce(p_token, '')) <> v_monitor.token_hash then
    raise exception 'Token de monitor inválido';
  end if;

  v_percent := case when (p_power->>'battery_percent') ~ '^([0-9]{1,3})$'
                    then least(100, greatest(0, (p_power->>'battery_percent')::integer)) else null end;
  v_present := case when p_power ? 'battery_present' then (p_power->>'battery_present')::boolean else null end;
  v_charging := case when p_power ? 'battery_charging' then (p_power->>'battery_charging')::boolean else null end;
  v_source := case when p_power->>'power_source' in ('ac','battery','unknown')
                   then p_power->>'power_source' else null end;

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
       set is_online = true, last_seen = v_now, last_recovery_at = v_now,
           power_source = v_source, battery_percent = v_percent,
           battery_present = v_present, battery_charging = v_charging, updated_at = v_now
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

  update lf_private.factory_monitor
     set is_online = true, last_seen = v_now, power_source = v_source,
         battery_percent = v_percent, battery_present = v_present,
         battery_charging = v_charging, updated_at = v_now
   where singleton = true;
  return jsonb_build_object('ok', true, 'online', true, 'recovered', false);
end $$;

grant execute on function public.lf_factory_heartbeat(text,jsonb) to anon, authenticated;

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
    return jsonb_build_object('online', false, 'last_seen', null, 'seconds_since', null,
      'outage_started_at', null, 'power_source', null, 'battery_percent', null,
      'battery_present', null, 'battery_charging', null);
  end if;
  v_age := case when v_monitor.last_seen is null then null
                else greatest(0, extract(epoch from (now() - v_monitor.last_seen))::integer) end;
  return jsonb_build_object(
    'online', coalesce(v_monitor.is_online, false) and coalesce(v_age <= 300, false),
    'last_seen', v_monitor.last_seen, 'seconds_since', v_age,
    'outage_started_at', v_monitor.outage_started_at,
    'power_source', v_monitor.power_source,
    'battery_percent', v_monitor.battery_percent,
    'battery_present', v_monitor.battery_present,
    'battery_charging', v_monitor.battery_charging
  );
end $$;
