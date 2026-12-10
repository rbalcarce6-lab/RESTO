-- Restaurante QR · 002
-- Completa el esquema y las funciones que usa el frontend actual:
-- panel del dueño, llamados al mozo, fotos de platos, marca del local y métricas.
-- Ejecutar DESPUÉS de 001_core.sql.

-- ============================================================
-- 1. Columnas nuevas
-- ============================================================
alter table locals
  add column if not exists brand_color text not null default '#1e3a5f',
  add column if not exists logo_path text not null default '',
  add column if not exists time_zone text not null default 'America/Argentina/Buenos_Aires';

alter table menu_items
  add column if not exists category text not null default '',
  add column if not exists details text not null default '',
  add column if not exists allergens text not null default '',
  add column if not exists image_path text not null default '';

alter table table_sessions
  add column if not exists call_at timestamptz,
  add column if not exists bill_at timestamptz;

-- ============================================================
-- 2. Índices para las consultas más frecuentes
-- ============================================================
create index if not exists staff_local_idx on staff(local_id);
create index if not exists orders_local_created_idx on orders(local_id, created_at desc);
create index if not exists order_items_order_idx on order_items(order_id);
create index if not exists payments_session_idx on payments(session_id);
create index if not exists table_sessions_local_status_idx on table_sessions(local_id, status);
create index if not exists menu_items_local_sort_idx on menu_items(local_id, sort, name);

-- ============================================================
-- 3. Storage: fotos de platos y logos
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'menu-photos',
  'menu-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "menu_photos_owner_insert" on storage.objects;
create policy "menu_photos_owner_insert" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'menu-photos'
  and exists (
    select 1 from staff s
    where s.user_id = auth.uid()
      and s.role = 'owner'
      and s.local_id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists "menu_photos_owner_update" on storage.objects;
create policy "menu_photos_owner_update" on storage.objects
for update to authenticated
using (
  bucket_id = 'menu-photos'
  and exists (
    select 1 from staff s
    where s.user_id = auth.uid()
      and s.role = 'owner'
      and s.local_id::text = (storage.foldername(name))[1]
  )
)
with check (
  bucket_id = 'menu-photos'
  and exists (
    select 1 from staff s
    where s.user_id = auth.uid()
      and s.role = 'owner'
      and s.local_id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists "menu_photos_owner_delete" on storage.objects;
create policy "menu_photos_owner_delete" on storage.objects
for delete to authenticated
using (
  bucket_id = 'menu-photos'
  and exists (
    select 1 from staff s
    where s.user_id = auth.uid()
      and s.role = 'owner'
      and s.local_id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists "menu_photos_read" on storage.objects;
create policy "menu_photos_read" on storage.objects
for select
using (bucket_id = 'menu-photos');

-- ============================================================
-- 4. Onboarding más claro y seguro
-- ============================================================
create or replace function create_local(p_name text, p_slug text, p_tables int default 10) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'nombre_invalido'; end if;
  if p_slug !~ '^[a-z0-9-]{3,40}$' then raise exception 'slug_invalido'; end if;

  begin
    insert into locals(name, slug)
    values (left(trim(p_name), 80), p_slug)
    returning id into v;
  exception when unique_violation then
    raise exception 'slug_en_uso';
  end;

  insert into staff(user_id, local_id, role) values (auth.uid(), v, 'owner');
  insert into tables(local_id, number)
    select v, g from generate_series(1, greatest(1, least(coalesce(p_tables, 10), 200))) g;
  return v;
end $$;

-- ============================================================
-- 5. Funciones del cliente
-- ============================================================
create or replace function get_menu(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'name', name,
    'description', description,
    'price_cents', price_cents,
    'available', available and (stock is null or stock > 0),
    'category', category,
    'details', details,
    'allergens', allergens,
    'image_path', image_path
  ) order by sort, name), '[]'::jsonb)
  from menu_items
  where local_id = (select local_id from table_sessions where token = p_token and status = 'open')
$$;

create or replace function get_session(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s table_sessions; res jsonb;
begin
  select * into s from table_sessions where token = p_token;
  if s.id is null then raise exception 'sesion_invalida'; end if;

  select jsonb_build_object(
    'status', s.status,
    'brand', (
      select jsonb_build_object('name', l.name, 'color', l.brand_color, 'logo', l.logo_path)
      from locals l where l.id = s.local_id
    ),
    'call', s.call_at is not null,
    'bill', s.bill_at is not null,
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'status', o.status,
        'total_cents', o.total_cents,
        'eta_seconds', case when o.status in ('new', 'preparing') then order_eta(o.id) end,
        'items', (
          select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty))
          from order_items i where i.order_id = o.id
        )
      ) order by o.created_at)
      from orders o where o.session_id = s.id and o.status <> 'cancelled'
    ), '[]'::jsonb),
    'total_cents', coalesce((
      select sum(total_cents) from orders where session_id = s.id and status <> 'cancelled'
    ), 0),
    'paid_cents', coalesce((
      select sum(amount_cents) from payments where session_id = s.id and status = 'paid'
    ), 0),
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'method', method, 'amount_cents', amount_cents))
      from payments where session_id = s.id and status = 'pending'
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;

create or replace function create_order(p_token uuid, p_client_key text, p_items jsonb, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare s table_sessions; o uuid; total int := 0; r record; m menu_items; ck text;
begin
  if p_client_key is null or length(trim(p_client_key)) = 0 then raise exception 'pedido_invalido'; end if;
  ck := left(p_client_key, 64);

  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;

  -- Idempotencia: el mismo client_key devuelve el mismo pedido.
  select id into o from orders where session_id = s.id and client_key = ck;
  if o is not null then return o; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'pedido_invalido'; end if;
  if jsonb_array_length(p_items) not between 1 and 40 then raise exception 'pedido_invalido'; end if;
  if (select count(*) from orders where session_id = s.id) >= 50 then raise exception 'limite_pedidos'; end if;

  begin
    insert into orders(local_id, session_id, table_id, client_key, note)
    values (s.local_id, s.id, s.table_id, ck, left(coalesce(p_note, ''), 300))
    returning id into o;
  exception when unique_violation then
    -- Dos toques simultáneos: devolver el pedido que ganó la carrera.
    select id into o from orders where session_id = s.id and client_key = ck;
    if o is null then raise; end if;
    return o;
  end;

  for r in select (e->>'id')::uuid as id, (e->>'qty')::int as qty
           from jsonb_array_elements(p_items) e loop
    if r.qty is null or r.qty not between 1 and 50 then raise exception 'cantidad_invalida'; end if;
    select * into m from menu_items where id = r.id and local_id = s.local_id for update;
    if m.id is null or not m.available or (m.stock is not null and m.stock < r.qty) then
      raise exception 'sin_stock:%', coalesce(m.name, '?');
    end if;
    if m.stock is not null then update menu_items set stock = stock - r.qty where id = m.id; end if;
    insert into order_items(order_id, item_id, name, unit_price_cents, qty, station)
    values (o, m.id, m.name, m.price_cents, r.qty, m.station);
    total := total + m.price_cents * r.qty;
  end loop;

  update orders set total_cents = total where id = o;
  return o;
end $$;

-- El cliente pide mozo o cuenta. Idempotente hasta que el personal lo atienda.
create or replace function call_staff(p_token uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare s table_sessions;
begin
  if p_kind not in ('waiter', 'bill') then raise exception 'tipo_invalido'; end if;
  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;

  if p_kind = 'waiter' then
    update table_sessions set call_at = coalesce(call_at, now()) where id = s.id;
  else
    update table_sessions set bill_at = coalesce(bill_at, now()) where id = s.id;
  end if;
end $$;

-- ============================================================
-- 6. Funciones del personal
-- ============================================================
create or replace function clear_call(p_session uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare s table_sessions;
begin
  if p_kind not in ('waiter', 'bill') then raise exception 'tipo_invalido'; end if;
  select * into s from table_sessions where id = p_session;
  if s.id is null or not is_staff(s.local_id, array['owner', 'cashier', 'waiter']) then
    raise exception 'no_autorizado';
  end if;

  if p_kind = 'waiter' then
    update table_sessions set call_at = null where id = s.id;
  else
    update table_sessions set bill_at = null where id = s.id;
  end if;
end $$;

-- Cierra sesiones abandonadas: +12 h, sin pedidos activos y sin saldo.
create or replace function expire_stale_sessions(p_local uuid) returns int
language plpgsql security definer set search_path = public as $$
declare ids uuid[] := '{}';
begin
  if not is_staff(p_local, array['owner', 'cashier', 'waiter']) then raise exception 'no_autorizado'; end if;

  with closed as (
    update table_sessions s
    set status = 'closed', closed_at = now()
    where s.local_id = p_local
      and s.status = 'open'
      and s.opened_at < now() - interval '12 hours'
      and not exists (
        select 1 from orders o
        where o.session_id = s.id and o.status in ('new', 'preparing', 'ready')
      )
      and coalesce((
        select sum(o.total_cents) from orders o
        where o.session_id = s.id and o.status <> 'cancelled'
      ), 0) - coalesce((
        select sum(p.amount_cents) from payments p
        where p.session_id = s.id and p.status = 'paid'
      ), 0) <= 0
    returning s.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into ids from closed;

  update payments set status = 'failed'
  where session_id = any(ids) and status = 'pending';

  return coalesce(array_length(ids, 1), 0);
end $$;

-- Ventas del día en la zona horaria del local (para el panel del dueño).
create or replace function sales_today(p_local uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tz text; d date;
begin
  if not is_staff(p_local, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  select coalesce(nullif(time_zone, ''), 'America/Argentina/Buenos_Aires')
  into tz from locals where id = p_local;
  if tz is null then raise exception 'local_inexistente'; end if;

  d := (now() at time zone tz)::date;

  return jsonb_build_object(
    'orders', (
      select count(*) from orders o
      where o.local_id = p_local and o.status <> 'cancelled'
        and (o.created_at at time zone tz)::date = d
    ),
    'paid_cents', (
      select coalesce(sum(p.amount_cents), 0) from payments p
      where p.local_id = p_local and p.status = 'paid'
        and (coalesce(p.confirmed_at, p.created_at) at time zone tz)::date = d
    ),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.name, 'qty', t.qty) order by t.qty desc)
      from (
        select oi.name, sum(oi.qty)::int as qty
        from orders o
        join order_items oi on oi.order_id = o.id
        where o.local_id = p_local and o.status <> 'cancelled'
          and (o.created_at at time zone tz)::date = d
        group by oi.name
        order by qty desc
        limit 5
      ) t
    ), '[]'::jsonb)
  );
end $$;

create or replace function list_staff(p_local uuid)
returns table(user_id uuid, email text, role text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  return query
    select s.user_id, u.email::text, s.role
    from staff s
    join auth.users u on u.id = s.user_id
    where s.local_id = p_local
    order by s.role, u.email;
end $$;

create or replace function add_staff(p_local uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  if p_role not in ('owner', 'cashier', 'kitchen', 'waiter') then raise exception 'rol_invalido'; end if;

  select id into u from auth.users
  where lower(email) = lower(trim(coalesce(p_email, '')))
  limit 1;

  if u is null then raise exception 'usuario_no_registrado'; end if;

  insert into staff(user_id, local_id, role)
  values (u, p_local, p_role)
  on conflict (user_id, local_id) do update set role = excluded.role;
end $$;

create or replace function remove_staff(p_local uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r text; owners int;
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  if p_user = auth.uid() then raise exception 'no_podes_quitarte'; end if;

  select role into r from staff where user_id = p_user and local_id = p_local;
  if r is null then raise exception 'staff_inexistente'; end if;

  if r = 'owner' then
    select count(*) into owners from staff where local_id = p_local and role = 'owner';
    if owners <= 1 then raise exception 'ultimo_dueno'; end if;
  end if;

  delete from staff where user_id = p_user and local_id = p_local;
end $$;

-- ============================================================
-- 7. Permisos de las funciones nuevas
-- ============================================================
revoke execute on function call_staff(uuid, text),
  clear_call(uuid, text),
  expire_stale_sessions(uuid),
  sales_today(uuid),
  list_staff(uuid),
  add_staff(uuid, text, text),
  remove_staff(uuid, uuid)
from public, anon;

grant execute on function call_staff(uuid, text) to anon, authenticated;
grant execute on function clear_call(uuid, text),
  expire_stale_sessions(uuid),
  sales_today(uuid),
  list_staff(uuid),
  add_staff(uuid, text, text),
  remove_staff(uuid, uuid)
to authenticated;

grant execute on function confirm_payment(uuid, text) to service_role;
