-- LA FÁBRICA · Resumen diario por correo (producción + litros)
-- Todos los días 11:00 (hora Argentina, UTC-3) se manda el resumen del día.
-- Si a las 12:00 no se pudo mandar (no había datos o falló el envío), se avisa al destinatario de avisos.
-- Proveedor: Brevo o Resend (la clave API se guarda cifrada en Supabase Vault, nunca en el frontend).
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- Esquema privado (configuración sin acceso desde la API pública)
-- ---------------------------------------------------------------------------
create schema if not exists lf_private;
revoke all on schema lf_private from public, anon, authenticated;

create table if not exists lf_private.email_config (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  provider text not null default 'brevo' check (provider in ('brevo', 'resend')),
  to_email text not null default 'charlisanna131271@gmail.com',
  alert_email text not null default 'charlisanna131271@gmail.com',
  from_email text,
  from_name text not null default 'La Fábrica',
  reply_to text,
  updated_at timestamptz not null default now()
);
insert into lf_private.email_config(id) values (true) on conflict (id) do nothing;
revoke all on table lf_private.email_config from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bitácora de envíos (solo lectura para el admin; la escriben las funciones)
-- ---------------------------------------------------------------------------
create table if not exists public.email_summary_log (
  id uuid primary key default gen_random_uuid(),
  summary_date date not null,
  kind text not null check (kind in ('resumen', 'aviso')),
  origin text not null default 'cron' check (origin in ('cron', 'manual', 'prueba')),
  recipient text not null,
  subject text not null,
  status text not null default 'pendiente' check (status in ('pendiente', 'enviado', 'error', 'omitido')),
  provider text,
  request_id bigint,
  provider_message_id text,
  http_status integer,
  error text,
  payload jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists email_summary_log_pending_idx
  on public.email_summary_log(status) where status = 'pendiente';
create index if not exists email_summary_log_date_idx
  on public.email_summary_log(summary_date desc, created_at desc);
-- Un solo resumen automático y un solo aviso por día.
create unique index if not exists email_summary_log_cron_summary_uidx
  on public.email_summary_log(summary_date) where kind = 'resumen' and origin = 'cron';
create unique index if not exists email_summary_log_alert_uidx
  on public.email_summary_log(summary_date) where kind = 'aviso';

alter table public.email_summary_log enable row level security;
revoke all on table public.email_summary_log from public, anon, authenticated;
grant select on table public.email_summary_log to authenticated;
drop policy if exists lf_email_log_admin_read on public.email_summary_log;
create policy lf_email_log_admin_read on public.email_summary_log
  for select to authenticated using (public.lf_is_admin());

-- ---------------------------------------------------------------------------
-- Utilidades de formato
-- ---------------------------------------------------------------------------
create or replace function lf_private.today_ar() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Argentina/Buenos_Aires')::date
$$;

create or replace function lf_private.fmt_num(p numeric) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v numeric := round(coalesce(p, 0), 3);
  v_neg boolean := v < 0;
  v_txt text;
  v_ip text;
  v_fp text;
  v_parts text[];
  v_out text := '';
begin
  if v_neg then v := abs(v); end if;
  v_txt := trim_scale(v)::text;
  v_parts := string_to_array(v_txt, '.');
  v_ip := v_parts[1];
  v_fp := coalesce(v_parts[2], '');
  while length(v_ip) > 3 loop
    v_out := '.' || right(v_ip, 3) || v_out;
    v_ip := left(v_ip, length(v_ip) - 3);
  end loop;
  v_out := v_ip || v_out;
  if length(v_fp) > 0 then v_out := v_out || ',' || v_fp; end if;
  if v_neg and v <> 0 then v_out := '-' || v_out; end if;
  return v_out;
end $$;

create or replace function lf_private.html_escape(p text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

create or replace function lf_private.date_label_long(p_date date) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_days text[] := array['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  v_months text[] := array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  v_day text;
begin
  v_day := v_days[extract(dow from p_date)::int + 1];
  return upper(left(v_day, 1)) || substr(v_day, 2) || ' '
    || extract(day from p_date)::int || ' de '
    || v_months[extract(month from p_date)::int] || ' de '
    || extract(year from p_date)::int;
end $$;

create or replace function lf_private.date_short(p_date date) returns text
language sql immutable set search_path = '' as $$
  select to_char(p_date, 'DD/MM/YYYY')
$$;

create or replace function lf_private.qty_text(p_qty numeric, p_unit text) returns text
language sql immutable set search_path = '' as $$
  select lf_private.fmt_num(p_qty) || ' ' ||
    case
      when round(coalesce(p_qty, 0), 3) = 1 then
        case lower(coalesce(nullif(btrim(p_unit), ''), 'unidades'))
          when 'unidad' then 'unidad'
          when 'unidades' then 'unidad'
          when 'kg' then 'kg'
          when 'litro' then 'litro'
          when 'litros' then 'litro'
          when 'bolsa' then 'bolsa'
          when 'bolsas' then 'bolsa'
          when 'bandeja' then 'bandeja'
          when 'bandejas' then 'bandeja'
          else coalesce(nullif(btrim(p_unit), ''), 'unidades')
        end
      else
        case lower(coalesce(nullif(btrim(p_unit), ''), 'unidades'))
          when 'unidad' then 'unidades'
          when 'unidades' then 'unidades'
          when 'kg' then 'kg'
          when 'litro' then 'litros'
          when 'litros' then 'litros'
          when 'bolsa' then 'bolsas'
          when 'bolsas' then 'bolsas'
          when 'bandeja' then 'bandejas'
          when 'bandejas' then 'bandejas'
          else coalesce(nullif(btrim(p_unit), ''), 'unidades')
        end
    end
$$;

-- ---------------------------------------------------------------------------
-- Datos del resumen de una fecha
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_summary_data(p_date date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_flavors text[] := array['Natural', 'Orégano', 'Ají', 'Chimichurri', 'Provenzal', 'Albahaca', 'Pesto', 'Locoto', 'Pimienta negra', 'Venezolano'];
  v_day record;
  v_saved boolean := false;
  v_tachos int := 0;
  v_lines text[] := '{}';
  v_line text;
  v_notes text := '';
  v_has_data boolean := false;
  v_items_count int := 0;
  v_chicos jsonb := '[]'::jsonb;
  v_medianos jsonb := '[]'::jsonb;
  v_grandes jsonb := '[]'::jsonb;
  v_barras jsonb := '[]'::jsonb;
  v_extras jsonb := '[]'::jsonb;
  v_milk_total numeric := 0;
  v_milk_entries int := 0;
  v_milk_dairies jsonb := '[]'::jsonb;
begin
  select pd.id, pd.notes into v_day
    from public.production_days pd
   where pd.production_date = p_date;
  v_saved := found;

  if v_saved then
    v_has_data := true;
    if v_day.notes is not null then
      foreach v_line in array string_to_array(replace(v_day.notes, E'\r\n', E'\n'), E'\n') loop
        if v_line ~* '^\s*Tachos:\s*\d+\s*$' then
          v_tachos := coalesce((regexp_match(v_line, '^\s*Tachos:\s*(\d+)\s*$', 'i'))[1]::int, 0);
        else
          v_lines := array_append(v_lines, v_line);
        end if;
      end loop;
      v_notes := btrim(array_to_string(v_lines, E'\n'));
    end if;
  end if;

  with src as (
    select pi.product_name, pi.flavor, pi.unit, pi.quantity, pi.source, pi.category
      from public.production_items pi
      join public.production_days pd on pd.id = pi.production_day_id
     where pd.production_date = p_date
  ),
  classified as (
    select s.*,
      case
        when s.source = 'calculadora' then
          case lower(btrim(coalesce(s.product_name, '')))
            when 'criollitos' then 'chicos'
            when 'criollos medianos' then 'medianos'
            when 'queso criollo grande' then 'grandes'
            when 'queso criollo en barra' then 'barras'
            else 'otros'
          end
        else 'extras'
      end as grp
    from src s
  ),
  agg as (
    select grp,
           coalesce(nullif(btrim(category), ''), 'Otros') as category,
           btrim(product_name) as product_name,
           nullif(btrim(coalesce(flavor, '')), '') as flavor,
           coalesce(nullif(lower(btrim(unit)), ''), 'unidades') as unit,
           sum(quantity) as qty
      from classified
     group by grp,
              coalesce(nullif(btrim(category), ''), 'Otros'),
              btrim(product_name),
              nullif(btrim(coalesce(flavor, '')), ''),
              coalesce(nullif(lower(btrim(unit)), ''), 'unidades')
  ),
  calc as (
    select grp, flavor, unit, qty,
           case when flavor is null then 98 else coalesce(array_position(v_flavors, flavor), 99) end as ord
      from agg
     where grp in ('chicos', 'medianos', 'grandes', 'barras')
  )
  select
    (select count(*) from agg),
    (select coalesce(jsonb_agg(jsonb_build_object('flavor', coalesce(flavor, 'Sin sabor'), 'qty', qty, 'unit', unit) order by ord, flavor), '[]'::jsonb) from calc where grp = 'chicos'),
    (select coalesce(jsonb_agg(jsonb_build_object('flavor', coalesce(flavor, 'Sin sabor'), 'qty', qty, 'unit', unit) order by ord, flavor), '[]'::jsonb) from calc where grp = 'medianos'),
    (select coalesce(jsonb_agg(jsonb_build_object('flavor', coalesce(flavor, 'Sin sabor'), 'qty', qty, 'unit', unit) order by ord, flavor), '[]'::jsonb) from calc where grp = 'grandes'),
    (select coalesce(jsonb_agg(jsonb_build_object('flavor', coalesce(flavor, 'Sin sabor'), 'qty', qty, 'unit', unit) order by ord, flavor), '[]'::jsonb) from calc where grp = 'barras'),
    (select coalesce(jsonb_agg(jsonb_build_object('category', a.category, 'product_name', a.product_name, 'flavor', a.flavor, 'qty', a.qty, 'unit', a.unit)
              order by coalesce(c.sort, 999), a.category, a.product_name, a.flavor nulls first, a.unit), '[]'::jsonb)
       from agg a
       left join public.categories c on c.name = a.category
      where a.grp in ('extras', 'otros'))
  into v_items_count, v_chicos, v_medianos, v_grandes, v_barras, v_extras;

  select coalesce(sum(x.liters), 0),
         coalesce(sum(x.cnt), 0),
         coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'liters', x.liters) order by d.name), '[]'::jsonb)
    into v_milk_total, v_milk_entries, v_milk_dairies
    from (
      select m.dairy_id, sum(m.liters) as liters, count(*) as cnt
        from public.milk_collection_entries m
       where m.collection_date = p_date
       group by m.dairy_id
    ) x
    join public.dairies d on d.id = x.dairy_id;

  if v_milk_entries > 0 then v_has_data := true; end if;

  return jsonb_build_object(
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'date_short', lf_private.date_short(p_date),
    'date_label', lf_private.date_label_long(p_date),
    'has_data', v_has_data,
    'production', jsonb_build_object(
      'saved', v_saved,
      'tachos', v_tachos,
      'rinden', v_tachos * 15,
      'notes', v_notes,
      'items_count', v_items_count,
      'chicos', v_chicos,
      'medianos', v_medianos,
      'grandes', v_grandes,
      'barras', v_barras,
      'extras', v_extras
    ),
    'milk', jsonb_build_object(
      'total', v_milk_total,
      'entries', v_milk_entries,
      'dairies', v_milk_dairies
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- HTML del resumen diario
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_summary_html(p_data jsonb, p_test boolean default false)
returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_html text;
  v_label text := coalesce(p_data->>'date_label', '');
  v_prod jsonb := coalesce(p_data->'production', '{}'::jsonb);
  v_milk jsonb := coalesce(p_data->'milk', '{}'::jsonb);
  v_saved boolean := coalesce((v_prod->>'saved')::boolean, false);
  v_tachos int := coalesce((v_prod->>'tachos')::int, 0);
  v_items int := coalesce((v_prod->>'items_count')::int, 0);
  v_notes text := coalesce(v_prod->>'notes', '');
  v_milk_total numeric := coalesce((v_milk->>'total')::numeric, 0);
  v_milk_count int := coalesce((v_milk->>'entries')::int, 0);
  v_chicos jsonb := coalesce(v_prod->'chicos', '[]'::jsonb);
  v_medianos jsonb := coalesce(v_prod->'medianos', '[]'::jsonb);
  v_grandes jsonb := coalesce(v_prod->'grandes', '[]'::jsonb);
  v_barras jsonb := coalesce(v_prod->'barras', '[]'::jsonb);
  v_extras jsonb := coalesce(v_prod->'extras', '[]'::jsonb);
  v_milk_dairies jsonb := coalesce(v_milk->'dairies', '[]'::jsonb);
  v_tachos_val text;
  v_tachos_sub text;
  v_milk_sub text;
  v_groups jsonb;
  v_grp jsonb;
  v_row jsonb;
  v_td_l text := 'padding:9px 0;border-bottom:1px solid #f0ece2;font-size:14px;color:#1f2328;vertical-align:top;';
  v_td_r text := 'padding:9px 0;border-bottom:1px solid #f0ece2;font-size:14px;color:#1f2328;text-align:right;font-weight:700;white-space:nowrap;vertical-align:top;';
  v_sub text := 'font-size:11px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:#8a7e67;margin:18px 0 2px 0;';
  v_empty text := 'background:#faf8f3;border:1px dashed #d9d2c3;border-radius:10px;padding:14px 16px;color:#8a7e67;font-size:13.5px;margin-top:8px;';
begin
  if v_saved then
    v_tachos_val := v_tachos::text;
    v_tachos_sub := case when v_tachos > 0 then 'rinden ' || (v_tachos * 15)::text || ' quesos chicos' else 'sin tachos cargados' end;
  else
    v_tachos_val := '—';
    v_tachos_sub := 'sin producción guardada';
  end if;
  v_milk_sub := case when v_milk_count > 0 then 'en ' || v_milk_count || case when v_milk_count = 1 then ' registro' else ' registros' end else 'sin litros cargados' end;

  v_html := '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Resumen · La Fábrica</title></head>'
    || '<body style="margin:0;padding:0;background:#f3f1ec;">'
    || '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Resumen de producción y litros del ' || lf_private.html_escape(v_label) || '.</div>'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f1ec;padding:24px 12px;"><tr><td align="center">'
    || '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e0d5;border-radius:16px;overflow:hidden;">'
    || '<tr><td style="background:#121416;padding:26px 28px 22px 28px;">'
    || '<div style="font-size:11px;font-weight:800;letter-spacing:2.4px;color:#e2b25a;text-transform:uppercase;">La Fábrica</div>'
    || '<div style="font-size:26px;line-height:1.15;font-weight:800;color:#ffffff;margin-top:8px;">Resumen del día</div>'
    || '<div style="font-size:14px;color:#c9c4b8;margin-top:7px;">' || lf_private.html_escape(v_label) || '</div>'
    || '</td></tr>';

  if coalesce(p_test, false) then
    v_html := v_html || '<tr><td style="background:#fff4d6;border-bottom:1px solid #f0dfb0;padding:10px 28px;font-size:12.5px;color:#7a5310;line-height:1.45;"><strong>Correo de prueba.</strong> Así se ve el resumen diario que se envía a las 11:00.</td></tr>';
  end if;

  v_html := v_html || '<tr><td style="padding:24px 28px 8px 28px;">'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
    || '<td width="48%" valign="top" style="background:#faf8f3;border:1px solid #ece6da;border-radius:12px;padding:14px 16px;">'
    || '<div style="font-size:10.5px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:#8a7e67;">Tachos</div>'
    || '<div style="font-size:26px;line-height:1.1;font-weight:800;color:#17191b;margin-top:5px;">' || lf_private.html_escape(v_tachos_val) || '</div>'
    || '<div style="font-size:12px;color:#8a7e67;margin-top:4px;">' || lf_private.html_escape(v_tachos_sub) || '</div>'
    || '</td>'
    || '<td width="4%" style="font-size:1px;line-height:1px;">&nbsp;</td>'
    || '<td width="48%" valign="top" style="background:#faf8f3;border:1px solid #ece6da;border-radius:12px;padding:14px 16px;">'
    || '<div style="font-size:10.5px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:#8a7e67;">Litros buscados</div>'
    || '<div style="font-size:26px;line-height:1.1;font-weight:800;color:#17191b;margin-top:5px;">' || lf_private.fmt_num(v_milk_total) || '<span style="font-size:14px;font-weight:700;color:#8a7e67;"> L</span></div>'
    || '<div style="font-size:12px;color:#8a7e67;margin-top:4px;">' || lf_private.html_escape(v_milk_sub) || '</div>'
    || '</td></tr></table>'
    || '<div style="font-size:17px;font-weight:800;color:#17191b;margin:24px 0 4px 0;">Producción del día</div>';

  if not v_saved then
    v_html := v_html || '<div style="' || v_empty || '">No hay producción guardada para este día.</div>';
  else
    if v_tachos > 0 then
      v_html := v_html || '<div style="background:#fbf6e9;border-left:3px solid #d9a441;border-radius:8px;padding:10px 13px;font-size:13.5px;color:#5d4a1f;margin:8px 0 4px 0;"><strong>Tachos: ' || v_tachos::text || '</strong> · rinden ' || (v_tachos * 15)::text || ' quesos chicos</div>';
    end if;
    if btrim(v_notes) <> '' then
      v_html := v_html || '<div style="background:#faf8f3;border-radius:10px;padding:11px 14px;margin:10px 0 2px 0;">'
        || '<div style="font-size:10.5px;font-weight:800;letter-spacing:1px;color:#8a7e67;text-transform:uppercase;">Nota del día</div>'
        || '<div style="font-size:13.5px;color:#3a3d40;margin-top:4px;white-space:pre-line;line-height:1.5;">' || lf_private.html_escape(v_notes) || '</div></div>';
    end if;

    v_groups := jsonb_build_array(
      jsonb_build_object('title', 'Quesos chicos · Criollitos', 'rows', v_chicos),
      jsonb_build_object('title', 'Quesos medianos · Criollos medianos', 'rows', v_medianos),
      jsonb_build_object('title', 'Quesos grandes · Queso Criollo Grande', 'rows', v_grandes),
      jsonb_build_object('title', 'Barras · Queso criollo en barra', 'rows', v_barras)
    );
    for v_grp in select value from jsonb_array_elements(v_groups) loop
      if jsonb_array_length(coalesce(v_grp->'rows', '[]'::jsonb)) > 0 then
        v_html := v_html || '<div style="' || v_sub || '">' || lf_private.html_escape(v_grp->>'title') || '</div>'
          || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
        for v_row in select value from jsonb_array_elements(v_grp->'rows') loop
          v_html := v_html || '<tr><td style="' || v_td_l || '">' || lf_private.html_escape(v_row->>'flavor') || '</td>'
            || '<td style="' || v_td_r || '">' || lf_private.html_escape(lf_private.qty_text((v_row->>'qty')::numeric, v_row->>'unit')) || '</td></tr>';
        end loop;
        v_html := v_html || '</table>';
      end if;
    end loop;

    if jsonb_array_length(v_extras) > 0 then
      v_html := v_html || '<div style="' || v_sub || '">Otras elaboraciones</div>'
        || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
      for v_row in select value from jsonb_array_elements(v_extras) loop
        v_html := v_html || '<tr><td style="' || v_td_l || '"><strong style="font-weight:700;">' || lf_private.html_escape(v_row->>'product_name') || '</strong>'
          || case when nullif(v_row->>'flavor', '') is not null then ' · ' || lf_private.html_escape(v_row->>'flavor') else '' end
          || ' <span style="color:#8a7e67;font-size:12px;">· ' || lf_private.html_escape(coalesce(v_row->>'category', 'Otros')) || '</span></td>'
          || '<td style="' || v_td_r || '">' || lf_private.html_escape(lf_private.qty_text((v_row->>'qty')::numeric, v_row->>'unit')) || '</td></tr>';
      end loop;
      v_html := v_html || '</table>';
    end if;

    if v_items = 0 then
      v_html := v_html || '<div style="' || v_empty || '">Sin elaboraciones cargadas para este día.</div>';
    end if;
  end if;

  v_html := v_html || '<div style="font-size:17px;font-weight:800;color:#17191b;margin:24px 0 4px 0;">Litros buscados</div>';
  if jsonb_array_length(v_milk_dairies) = 0 then
    v_html := v_html || '<div style="' || v_empty || '">No hay litros cargados para este día.</div>';
  else
    v_html := v_html || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    for v_row in select value from jsonb_array_elements(v_milk_dairies) loop
      v_html := v_html || '<tr><td style="' || v_td_l || '">' || lf_private.html_escape(v_row->>'name') || '</td>'
        || '<td style="' || v_td_r || '">' || lf_private.fmt_num((v_row->>'liters')::numeric) || ' L</td></tr>';
    end loop;
    v_html := v_html || '<tr><td style="padding:11px 0 0 0;font-size:13.5px;font-weight:800;color:#17191b;">Total del día</td>'
      || '<td style="padding:11px 0 0 0;font-size:15px;font-weight:800;color:#17191b;text-align:right;white-space:nowrap;">' || lf_private.fmt_num(v_milk_total) || ' L</td></tr>'
      || '</table>';
  end if;

  v_html := v_html || '</td></tr>'
    || '<tr><td style="padding:18px 28px 24px 28px;border-top:1px solid #ece6da;background:#fcfbf8;">'
    || '<div style="font-size:12px;color:#8a7e67;line-height:1.55;">Enviado automáticamente por <strong style="color:#5c5343;">La Fábrica · Pedidos y gestión</strong>. Resumen diario de las 11:00 (hora Argentina).</div>'
    || '<div style="margin-top:11px;"><a href="https://santiagosanna25-cpu.github.io/lafabrica-gestion/" style="display:inline-block;padding:9px 15px;background:#17191b;color:#ffffff;text-decoration:none;border-radius:9px;font-size:12.5px;font-weight:700;">Abrir la app</a></div>'
    || '</td></tr></table></td></tr></table></body></html>';

  return v_html;
end $$;

-- ---------------------------------------------------------------------------
-- HTML del aviso de las 12:00
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_alert_html(p_date date, p_reason text)
returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_label text := lf_private.date_label_long(p_date);
  v_html text;
begin
  v_html := '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aviso · La Fábrica</title></head>'
    || '<body style="margin:0;padding:0;background:#f3f1ec;">'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f1ec;padding:24px 12px;"><tr><td align="center">'
    || '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e0d5;border-radius:16px;overflow:hidden;">'
    || '<tr><td style="background:#121416;padding:26px 28px 22px 28px;">'
    || '<div style="font-size:11px;font-weight:800;letter-spacing:2.4px;color:#e2b25a;text-transform:uppercase;">La Fábrica</div>'
    || '<div style="font-size:26px;line-height:1.15;font-weight:800;color:#ffffff;margin-top:8px;">No se envió el resumen</div>'
    || '<div style="font-size:14px;color:#c9c4b8;margin-top:7px;">' || lf_private.html_escape(v_label) || '</div>'
    || '</td></tr>'
    || '<tr><td style="padding:26px 28px 26px 28px;">'
    || '<div style="font-size:15px;color:#1f2328;line-height:1.6;">Hoy no se envió el resumen diario de producción y litros de La Fábrica.</div>'
    || '<div style="margin-top:14px;background:#fdf2f2;border-left:3px solid #d9534f;border-radius:8px;padding:12px 15px;font-size:13.5px;color:#6b2b2a;line-height:1.55;"><strong>Motivo:</strong> ' || lf_private.html_escape(coalesce(p_reason, 'No se pudo completar el envío.')) || '</div>'
    || '<div style="font-size:13.5px;color:#5c5343;line-height:1.6;margin-top:16px;">Podés ver la producción y los litros cargados en la app.</div>'
    || '<div style="margin-top:14px;"><a href="https://santiagosanna25-cpu.github.io/lafabrica-gestion/" style="display:inline-block;padding:10px 16px;background:#17191b;color:#ffffff;text-decoration:none;border-radius:9px;font-size:13px;font-weight:700;">Abrir la app</a></div>'
    || '</td></tr>'
    || '<tr><td style="padding:18px 28px 24px 28px;border-top:1px solid #ece6da;background:#fcfbf8;">'
    || '<div style="font-size:12px;color:#8a7e67;line-height:1.55;">Aviso automático de las 12:00 (hora Argentina) · <strong style="color:#5c5343;">La Fábrica · Pedidos y gestión</strong></div>'
    || '</td></tr></table></td></tr></table></body></html>';
  return v_html;
end $$;

-- ---------------------------------------------------------------------------
-- Envío al proveedor (Brevo o Resend) vía pg_net
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_provider_send(
  p_provider text,
  p_key text,
  p_from_name text,
  p_from_email text,
  p_reply_to text,
  p_to_email text,
  p_subject text,
  p_html text
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_body jsonb;
  v_headers jsonb;
  v_req bigint;
  v_name text := coalesce(nullif(btrim(p_from_name), ''), 'La Fábrica');
begin
  if p_provider = 'brevo' then
    v_body := jsonb_build_object(
      'sender', jsonb_build_object('name', v_name, 'email', p_from_email),
      'to', jsonb_build_array(jsonb_build_object('email', p_to_email)),
      'subject', p_subject,
      'htmlContent', p_html
    );
    if nullif(btrim(coalesce(p_reply_to, '')), '') is not null then
      v_body := v_body || jsonb_build_object('replyTo', jsonb_build_object('email', btrim(p_reply_to)));
    end if;
    v_headers := jsonb_build_object('api-key', p_key, 'content-type', 'application/json', 'accept', 'application/json');
    v_req := net.http_post(
      url := 'https://api.brevo.com/v3/smtp/email',
      body := v_body,
      params := '{}'::jsonb,
      headers := v_headers,
      timeout_milliseconds := 15000
    );
  elsif p_provider = 'resend' then
    v_body := jsonb_build_object(
      'from', v_name || ' <' || p_from_email || '>',
      'to', jsonb_build_array(p_to_email),
      'subject', p_subject,
      'html', p_html
    );
    if nullif(btrim(coalesce(p_reply_to, '')), '') is not null then
      v_body := v_body || jsonb_build_object('reply_to', btrim(p_reply_to));
    end if;
    v_headers := jsonb_build_object('Authorization', 'Bearer ' || p_key, 'Content-Type', 'application/json');
    v_req := net.http_post(
      url := 'https://api.resend.com/emails',
      body := v_body,
      params := '{}'::jsonb,
      headers := v_headers,
      timeout_milliseconds := 15000
    );
  else
    raise exception 'Proveedor de correo no soportado: %', p_provider;
  end if;
  return v_req;
end $$;

-- ---------------------------------------------------------------------------
-- Configuración vista por el admin (sin exponer la clave API)
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_config_json() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cfg lf_private.email_config%rowtype;
  v_key text;
begin
  select * into v_cfg from lf_private.email_config where id = true;
  if not found then
    return jsonb_build_object('enabled', false, 'has_api_key', false);
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'lf_email_api_key' limit 1;
  return jsonb_build_object(
    'enabled', v_cfg.enabled,
    'provider', v_cfg.provider,
    'to_email', v_cfg.to_email,
    'alert_email', v_cfg.alert_email,
    'from_email', v_cfg.from_email,
    'from_name', v_cfg.from_name,
    'reply_to', v_cfg.reply_to,
    'has_api_key', nullif(btrim(coalesce(v_key, '')), '') is not null,
    'api_key_hint', case when nullif(btrim(coalesce(v_key, '')), '') is not null then '••••' || right(v_key, 4) else null end
  );
end $$;

create or replace function public.lf_email_config_get() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lf_is_admin() then raise exception 'Solo administrador'; end if;
  return lf_private.email_config_json();
end $$;

create or replace function public.lf_email_config_set(
  p_provider text,
  p_to_email text,
  p_alert_email text,
  p_from_email text,
  p_from_name text,
  p_enabled boolean,
  p_api_key text default null,
  p_reply_to text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_secret_id uuid;
  v_provider text := lower(btrim(coalesce(p_provider, 'brevo')));
  v_to text := lower(btrim(coalesce(p_to_email, '')));
  v_alert text := lower(btrim(coalesce(p_alert_email, '')));
  v_from text := lower(btrim(coalesce(p_from_email, '')));
  v_name text := btrim(coalesce(p_from_name, ''));
  v_reply text := lower(btrim(coalesce(p_reply_to, '')));
  v_re text := '^[^@\s]+@[^@\s]+\.[^@\s]+$';
begin
  if not public.lf_is_admin() then raise exception 'Solo administrador'; end if;
  if v_provider not in ('brevo', 'resend') then raise exception 'Proveedor de correo inválido.'; end if;
  if v_to !~* v_re then raise exception 'El correo destinatario no es válido.'; end if;
  if v_alert = '' then v_alert := v_to; end if;
  if v_alert !~* v_re then raise exception 'El correo para el aviso no es válido.'; end if;
  if v_from <> '' and v_from !~* v_re then raise exception 'El correo remitente no es válido.'; end if;
  if v_reply <> '' and v_reply !~* v_re then raise exception 'El correo de respuesta no es válido.'; end if;
  if v_name = '' then v_name := 'La Fábrica'; end if;

  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'lf_email_api_key' limit 1;
  if nullif(btrim(coalesce(p_api_key, '')), '') is not null then
    v_key := btrim(p_api_key);
    select id into v_secret_id from vault.secrets where name = 'lf_email_api_key' limit 1;
    if v_secret_id is null then
      perform vault.create_secret(v_key, 'lf_email_api_key', 'Clave API para el resumen diario de La Fábrica');
    else
      perform vault.update_secret(v_secret_id, v_key, 'lf_email_api_key', 'Clave API para el resumen diario de La Fábrica');
    end if;
  end if;

  if coalesce(p_enabled, false) and (v_from = '' or nullif(btrim(coalesce(v_key, '')), '') is null) then
    raise exception 'Para activar el envío automático cargá el correo remitente y la clave API.';
  end if;

  update lf_private.email_config
     set enabled = coalesce(p_enabled, false),
         provider = v_provider,
         to_email = v_to,
         alert_email = v_alert,
         from_email = nullif(v_from, ''),
         from_name = v_name,
         reply_to = nullif(v_reply, ''),
         updated_at = now()
   where id = true;
  return lf_private.email_config_json();
end $$;

-- ---------------------------------------------------------------------------
-- Despacho genérico (crea la entrada en la bitácora y encola el envío)
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_dispatch(
  p_summary_date date,
  p_kind text,
  p_origin text,
  p_recipient text,
  p_subject text,
  p_html text,
  p_payload jsonb,
  p_allow_disabled boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cfg lf_private.email_config%rowtype;
  v_key text;
  v_log_id uuid;
  v_req bigint;
  v_error text := null;
  v_log public.email_summary_log%rowtype;
begin
  select * into v_cfg from lf_private.email_config where id = true;
  if not found then raise exception 'Falta la configuración de correo.'; end if;
  if not v_cfg.enabled and not p_allow_disabled then
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'deshabilitado', 'message', 'El envío automático está desactivado.');
  end if;

  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'lf_email_api_key' limit 1;
  if nullif(btrim(coalesce(v_key, '')), '') is null then
    v_error := 'Falta cargar la clave API del proveedor de correo.';
  elsif nullif(btrim(coalesce(v_cfg.from_email, '')), '') is null then
    v_error := 'Falta cargar el correo remitente.';
  elsif nullif(btrim(coalesce(p_recipient, '')), '') is null then
    v_error := 'Falta el correo destinatario.';
  end if;

  insert into public.email_summary_log(summary_date, kind, origin, recipient, subject, status, provider, error, payload)
  values (p_summary_date, p_kind, p_origin, coalesce(p_recipient, ''), p_subject,
          case when v_error is null then 'pendiente' else 'error' end,
          v_cfg.provider, v_error, p_payload)
  returning id into v_log_id;

  if v_error is null then
    begin
      v_req := lf_private.email_provider_send(v_cfg.provider, v_key, v_cfg.from_name, v_cfg.from_email, v_cfg.reply_to, p_recipient, p_subject, p_html);
      update public.email_summary_log set request_id = v_req where id = v_log_id;
    exception when others then
      update public.email_summary_log set status = 'error', error = left(sqlerrm, 500) where id = v_log_id;
    end;
  end if;

  select * into v_log from public.email_summary_log where id = v_log_id;
  return jsonb_build_object(
    'ok', v_log.status = 'pendiente',
    'log_id', v_log.id,
    'status', v_log.status,
    'request_id', v_log.request_id,
    'recipient', v_log.recipient,
    'subject', v_log.subject,
    'error', v_log.error
  );
end $$;

create or replace function lf_private.email_send_summary_internal(
  p_date date,
  p_origin text,
  p_allow_disabled boolean,
  p_force boolean,
  p_test boolean,
  p_to_override text,
  p_subject_prefix text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cfg lf_private.email_config%rowtype;
  v_data jsonb;
  v_to text;
  v_subject text;
begin
  select * into v_cfg from lf_private.email_config where id = true;
  if not found then raise exception 'Falta la configuración de correo.'; end if;
  v_data := lf_private.email_summary_data(p_date);
  if not coalesce(p_force, false) and not coalesce((v_data->>'has_data')::boolean, false) then
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'sin_datos', 'message', 'No hay producción ni litros cargados para hoy.');
  end if;
  v_to := coalesce(nullif(btrim(coalesce(p_to_override, '')), ''), v_cfg.to_email);
  v_subject := coalesce(p_subject_prefix, '') || 'La Fábrica · Resumen del día · ' || (v_data->>'date_short');
  return lf_private.email_dispatch(
    p_date, 'resumen', p_origin, v_to, v_subject,
    lf_private.email_summary_html(v_data, coalesce(p_test, false)),
    v_data, p_allow_disabled
  );
end $$;

-- ---------------------------------------------------------------------------
-- Sincroniza las respuestas de pg_net con la bitácora
-- ---------------------------------------------------------------------------
create or replace function lf_private.email_sync_all(p_log_id uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_log public.email_summary_log%rowtype;
  v_resp record;
  v_count int := 0;
  v_msg_id text;
  v_err text;
begin
  for v_log in
    select * from public.email_summary_log
     where status = 'pendiente' and request_id is not null
       and (p_log_id is null or id = p_log_id)
     order by created_at
  loop
    select * into v_resp from net._http_response r where r.id = v_log.request_id;
    if found then
      if coalesce(v_resp.status_code, 0) between 200 and 299 and not coalesce(v_resp.timed_out, false) then
        v_msg_id := null;
        if v_resp.content is not null and left(btrim(v_resp.content), 1) = '{' then
          begin
            v_msg_id := coalesce(v_resp.content::jsonb->>'id', v_resp.content::jsonb->>'messageId');
          exception when others then
            v_msg_id := null;
          end;
        end if;
        update public.email_summary_log
           set status = 'enviado', http_status = v_resp.status_code, sent_at = coalesce(v_resp.created, now()),
               provider_message_id = v_msg_id, error = null
         where id = v_log.id;
      else
        v_err := nullif(btrim(coalesce(v_resp.error_msg, '')), '');
        if v_err is null and coalesce(v_resp.timed_out, false) then
          v_err := 'El servicio de correo no respondió a tiempo.';
        end if;
        if v_err is null and nullif(btrim(coalesce(v_resp.content, '')), '') is not null then
          begin
            v_err := coalesce(v_resp.content::jsonb->>'message', v_resp.content::jsonb->>'error', v_resp.content::jsonb->>'code', v_resp.content);
          exception when others then
            v_err := v_resp.content;
          end;
        end if;
        if v_err is null then v_err := 'Error HTTP ' || coalesce(v_resp.status_code::text, 'desconocido'); end if;
        update public.email_summary_log
           set status = 'error', http_status = v_resp.status_code, error = left(v_err, 500)
         where id = v_log.id;
      end if;
      v_count := v_count + 1;
    elsif v_log.created_at < now() - interval '5 minutes' then
      update public.email_summary_log
         set status = 'error', error = 'Sin respuesta del servicio de correo.'
       where id = v_log.id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- Tareas programadas (pg_cron usa UTC; Argentina es UTC-3 todo el año)
--   11:00 ART = 14:00 UTC -> resumen
--   12:00 ART = 15:00 UTC -> aviso si el resumen no salió
-- ---------------------------------------------------------------------------
create or replace function public.lf_email_cron_sync() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Solo cron'; end if;
  return lf_private.email_sync_all();
end $$;

create or replace function public.lf_email_cron_summary() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := lf_private.today_ar();
  v_cfg lf_private.email_config%rowtype;
  v_data jsonb;
  v_existing uuid;
begin
  if session_user not in ('postgres', 'supabase_admin') then raise exception 'Solo cron'; end if;
  select * into v_cfg from lf_private.email_config where id = true;
  if not found or not v_cfg.enabled then
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'deshabilitado');
  end if;
  select id into v_existing from public.email_summary_log
   where summary_date = v_today and kind = 'resumen' and origin = 'cron' limit 1;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'ya_existe');
  end if;

  v_data := lf_private.email_summary_data(v_today);
  if not coalesce((v_data->>'has_data')::boolean, false) then
    insert into public.email_summary_log(summary_date, kind, origin, recipient, subject, status, provider, error, payload)
    values (v_today, 'resumen', 'cron', v_cfg.to_email,
            'La Fábrica · Resumen del día · ' || (v_data->>'date_short'),
            'omitido', v_cfg.provider,
            'No había producción guardada ni litros cargados a las 11:00.', v_data)
    on conflict do nothing;
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'sin_datos');
  end if;

  return lf_private.email_send_summary_internal(v_today, 'cron', false, true, false, null, '');
exception when others then
  begin
    insert into public.email_summary_log(summary_date, kind, origin, recipient, subject, status, provider, error, payload)
    values (v_today, 'resumen', 'cron', coalesce(v_cfg.to_email, ''),
            'La Fábrica · Resumen del día · ' || lf_private.date_short(v_today),
            'error', coalesce(v_cfg.provider, 'brevo'), left(sqlerrm, 500), coalesce(v_data, '{}'::jsonb))
    on conflict do nothing;
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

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
  if v_found and v_sum.status = 'enviado' then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'enviado');
  end if;

  select id into v_existing from public.email_summary_log
   where summary_date = v_today and kind = 'aviso' limit 1;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'aviso_ya_existe');
  end if;

  if not v_found then
    v_reason := 'No se registró el envío del resumen de las 11:00.';
  elsif v_sum.status = 'omitido' then
    v_reason := 'A las 11:00 no había producción guardada ni litros cargados en la app, por eso no se envió el resumen.';
  elsif v_sum.status = 'error' then
    v_reason := 'Hubo un problema al enviar el resumen de las 11:00: el servicio de correo no confirmó el envío.';
  else
    v_reason := 'El envío del resumen de las 11:00 no se confirmó antes de las 12:00.';
  end if;

  v_subject := 'La Fábrica · No se envió el resumen del día · ' || lf_private.date_short(v_today);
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

-- ---------------------------------------------------------------------------
-- RPCs para el panel Admin
-- ---------------------------------------------------------------------------
create or replace function public.lf_email_send_test(p_to_email text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_to text;
  v_admin_email text := nullif(btrim(coalesce(auth.jwt()->>'email', '')), '');
  v_today date := lf_private.today_ar();
begin
  if not public.lf_is_admin() then raise exception 'Solo administrador'; end if;
  v_to := coalesce(nullif(btrim(coalesce(p_to_email, '')), ''), v_admin_email);
  if v_to is null or v_to !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'No se encontró un correo válido para la prueba.';
  end if;
  return lf_private.email_send_summary_internal(v_today, 'prueba', true, true, true, v_to, '[Prueba] ');
end $$;

create or replace function public.lf_email_send_summary_now() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := lf_private.today_ar();
  v_data jsonb;
begin
  if not public.lf_is_admin() then raise exception 'Solo administrador'; end if;
  v_data := lf_private.email_summary_data(v_today);
  if not coalesce((v_data->>'has_data')::boolean, false) then
    return jsonb_build_object('ok', false, 'skipped', true, 'reason', 'sin_datos', 'message', 'Hoy no hay producción guardada ni litros cargados todavía.');
  end if;
  return lf_private.email_send_summary_internal(v_today, 'manual', true, true, false, null, '');
end $$;

create or replace function public.lf_email_logs(p_limit int default 12)
returns table (
  id uuid,
  summary_date date,
  kind text,
  origin text,
  recipient text,
  subject text,
  status text,
  error text,
  created_at timestamptz,
  sent_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lf_is_admin() then raise exception 'Solo administrador'; end if;
  perform lf_private.email_sync_all();
  return query
    select l.id, l.summary_date, l.kind, l.origin, l.recipient, l.subject, l.status, l.error, l.created_at, l.sent_at
      from public.email_summary_log l
     order by l.created_at desc
     limit greatest(1, least(coalesce(p_limit, 12), 50));
end $$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'lf_private'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;

revoke all on function public.lf_email_config_get() from public, anon;
grant execute on function public.lf_email_config_get() to authenticated;

revoke all on function public.lf_email_config_set(text, text, text, text, text, boolean, text, text) from public, anon;
grant execute on function public.lf_email_config_set(text, text, text, text, text, boolean, text, text) to authenticated;

revoke all on function public.lf_email_send_test(text) from public, anon;
grant execute on function public.lf_email_send_test(text) to authenticated;

revoke all on function public.lf_email_send_summary_now() from public, anon;
grant execute on function public.lf_email_send_summary_now() to authenticated;

revoke all on function public.lf_email_logs(integer) from public, anon;
grant execute on function public.lf_email_logs(integer) to authenticated;

revoke all on function public.lf_email_cron_sync() from public, anon, authenticated;
revoke all on function public.lf_email_cron_summary() from public, anon, authenticated;
revoke all on function public.lf_email_cron_alert() from public, anon, authenticated;

-- Los clientes de la app no necesitan llamar a pg_net directamente.
-- (En Supabase hospedado estas funciones pertenecen a supabase_admin, así que el REVOKE
--  puede no aplicarse; el esquema net no está expuesto por PostgREST.)
revoke execute on function net.http_post(text, jsonb, jsonb, jsonb, integer) from public, anon, authenticated;
revoke execute on function net.http_get(text, jsonb, jsonb, integer) from public, anon, authenticated;
revoke execute on function net.http_delete(text, jsonb, jsonb, integer, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Programación (idempotente)
-- ---------------------------------------------------------------------------
do $$
declare j record;
begin
  for j in select jobid from cron.job where jobname in ('lf-email-sync', 'lf-email-summary', 'lf-email-alert') loop
    perform cron.unschedule(j.jobid);
  end loop;
end $$;

select cron.schedule('lf-email-sync', '* * * * *', $cmd$select public.lf_email_cron_sync();$cmd$);
select cron.schedule('lf-email-summary', '0 14 * * *', $cmd$select public.lf_email_cron_summary();$cmd$);
select cron.schedule('lf-email-alert', '0 15 * * *', $cmd$select public.lf_email_cron_alert();$cmd$);

commit;
