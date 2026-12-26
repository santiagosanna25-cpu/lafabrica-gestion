-- La Fábrica: resumen y aviso de cargas incompletas (hora Argentina)
begin;
create or replace function public.lf_email_cron_alert() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := lf_private.today_ar();
  v_cfg lf_private.email_config%rowtype;
  v_sum public.email_summary_log%rowtype;
  v_found boolean := false;
  v_reason text;
  v_subject text;
  v_payload jsonb;
  v_existing uuid;
begin
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Solo cron'; end if;
  select * into v_cfg from lf_private.email_config where id = true;
  if not found or not v_cfg.enabled then
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'deshabilitado');
  end if;

  perform lf_private.email_sync_all();

  select * into v_sum from public.email_summary_log l
   where l.summary_date = v_today and l.kind = 'resumen' and l.origin = 'cron'
   order by l.created_at desc limit 1;
  v_found := found;


  select id into v_existing from public.email_summary_log
   where summary_date = v_today and kind = 'aviso' limit 1;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'aviso_ya_existe');
  end if;

  v_payload := lf_private.email_summary_data(v_today);
  if v_found and v_sum.status = 'enviado' then
    if not coalesce((v_payload->'production'->>'saved')::boolean, false) then
      v_reason := 'Falta cargar la producción del día.';
    elsif coalesce((v_payload->'milk'->>'entries')::int, 0) = 0 then
      v_reason := 'Falta cargar los litros de leche del día.';
    else
      return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'completo');
    end if;
  elsif not v_found then
    v_reason := 'No se registró el envío del resumen de las 12:00.';
  elsif v_sum.status = 'omitido' then
    v_reason := 'A las 12:00 no había producción guardada ni litros cargados en la app, por eso no se envió el resumen.';
  elsif v_sum.status = 'error' then
    v_reason := 'Hubo un problema al enviar el resumen de las 12:00: el servicio de correo no confirmó el envío.';
  else
    v_reason := 'El envío del resumen de las 12:05 no se confirmó antes de las 12:00.';
  end if;

  v_subject := 'La Fábrica · Aviso de carga diaria · ' || lf_private.date_short(v_today);
  v_payload := jsonb_build_object(
    'reason', v_reason,
    'summary_log_id', case when v_found then v_sum.id end,
    'summary_status', case when v_found then v_sum.status end,
    'summary_error', case when v_found then v_sum.error end
  );
  return lf_private.email_dispatch(
    v_today, 'aviso', 'cron', v_cfg.alert_email, v_subject,
    lf_private.email_alert_html(v_today, v_reason), v_payload, false
  );
exception when others then
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;


-- Resumen a las 12:00; aviso a las 12:05. Se conserva el proveedor y la configuración existente.
do $$ declare j record; begin
 for j in select jobid from cron.job where jobname in ('lf-email-summary','lf-email-alert') loop perform cron.unschedule(j.jobid); end loop;
end $$;
select cron.schedule('lf-email-summary','0 15 * * *',$cmd$select public.lf_email_cron_summary();$cmd$);
select cron.schedule('lf-email-alert','5 15 * * *',$cmd$select public.lf_email_cron_alert();$cmd$);
commit;
