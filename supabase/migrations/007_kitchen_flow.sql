-- Restaurante QR · 007
-- Flujo de cocina configurable por local:
--   simple: cocina prepara y marca listo; el mozo puede confirmar la entrega.
--   chef:   el jefe de cocina aprueba que el plato está listo; el mozo entrega.
--   strict: caja/dueño aprueba el pedido antes de que entre a cocina;
--           después el jefe de cocina aprueba "Listo" y el mozo entrega.
-- Ejecutar DESPUÉS de 006_reviews.sql.

-- ============================================================
-- 1. Configuración y roles nuevos
-- ============================================================
alter table locals
  add column if not exists kitchen_mode text not null default 'simple';

alter table locals drop constraint if exists locals_kitchen_mode_check;
alter table locals add constraint locals_kitchen_mode_check
  check (kitchen_mode in ('simple', 'chef', 'strict'));

alter table staff drop constraint if exists staff_role_check;
alter table staff add constraint staff_role_check
  check (role in ('owner', 'cashier', 'kitchen', 'chef', 'waiter'));

alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('pending', 'new', 'preparing', 'ready', 'delivered', 'cancelled'));

-- Trazabilidad: quién aprobó, quién dio el plato por listo y quién lo entregó.
alter table orders
  add column if not exists approved_by uuid,
  add column if not exists approved_at timestamptz,
  add column if not exists ready_by uuid,
  add column if not exists ready_at timestamptz,
  add column if not exists delivered_by uuid,
  add column if not exists delivered_at timestamptz;

create index if not exists orders_pending_idx
  on orders(local_id, created_at) where status = 'pending';

-- ============================================================
-- 2. Al crear el local se elige el flujo de cocina
-- ============================================================
drop function if exists create_local(text, text, int);
create function create_local(
  p_name text,
  p_slug text,
  p_tables int default 10,
  p_kitchen_mode text default 'simple'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'nombre_invalido'; end if;
  if p_slug !~ '^[a-z0-9-]{3,40}$' then raise exception 'slug_invalido'; end if;
  if p_kitchen_mode not in ('simple', 'chef', 'strict') then raise exception 'flujo_invalido'; end if;

  begin
    insert into locals(name, slug, kitchen_mode)
    values (left(trim(p_name), 80), p_slug, p_kitchen_mode)
    returning id into v;
  exception when unique_violation then
    raise exception 'slug_en_uso';
  end;

  insert into staff(user_id, local_id, role) values (auth.uid(), v, 'owner');
  insert into tables(local_id, number)
    select v, g from generate_series(1, greatest(1, least(coalesce(p_tables, 10), 200))) g;
  return v;
end $$;

revoke execute on function create_local(text, text, int, text) from public;
grant execute on function create_local(text, text, int, text) to authenticated;

-- ============================================================
-- 3. El personal ahora puede ser "Jefe de cocina"
-- ============================================================
create or replace function add_staff(p_local uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  if p_role not in ('owner', 'cashier', 'kitchen', 'chef', 'waiter') then raise exception 'rol_invalido'; end if;

  select id into u from auth.users
  where lower(email) = lower(trim(coalesce(p_email, '')))
  limit 1;

  if u is null then raise exception 'usuario_no_registrado'; end if;

  insert into staff(user_id, local_id, role)
  values (u, p_local, p_role)
  on conflict (user_id, local_id) do update set role = excluded.role;
end $$;

-- ============================================================
-- 4. En modo estricto el pedido nace "pendiente" de aprobación
-- ============================================================
create or replace function create_order(p_token uuid, p_client_key text, p_items jsonb, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s table_sessions; o uuid; total int := 0; r record; m menu_items; ck text;
  req_ids text[]; removed_json jsonb; matched int; mode text;
begin
  if p_client_key is null or length(trim(p_client_key)) = 0 then raise exception 'pedido_invalido'; end if;
  ck := left(p_client_key, 64);

  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;

  select kitchen_mode into mode from locals where id = s.local_id;

  -- Idempotencia: el mismo client_key devuelve el mismo pedido.
  select id into o from orders where session_id = s.id and client_key = ck;
  if o is not null then return o; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'pedido_invalido'; end if;
  if jsonb_array_length(p_items) not between 1 and 40 then raise exception 'pedido_invalido'; end if;
  if (select count(*) from orders where session_id = s.id) >= 50 then raise exception 'limite_pedidos'; end if;

  begin
    insert into orders(local_id, session_id, table_id, client_key, note, status)
    values (
      s.local_id, s.id, s.table_id, ck, left(coalesce(p_note, ''), 300),
      case when mode = 'strict' then 'pending' else 'new' end
    )
    returning id into o;
  exception when unique_violation then
    select id into o from orders where session_id = s.id and client_key = ck;
    if o is null then raise; end if;
    return o;
  end;

  for r in select
      (e->>'id')::uuid as id,
      (e->>'qty')::int as qty,
      coalesce(e->'removed', '[]'::jsonb) as removed
    from jsonb_array_elements(p_items) e
  loop
    if r.qty is null or r.qty not between 1 and 50 then raise exception 'cantidad_invalida'; end if;
    if jsonb_typeof(r.removed) <> 'array' then raise exception 'pedido_invalido'; end if;

    select * into m from menu_items where id = r.id and local_id = s.local_id for update;
    if m.id is null or not m.available or (m.stock is not null and m.stock < r.qty) then
      raise exception 'sin_stock:%', coalesce(m.name, '?');
    end if;

    select coalesce(array_agg(distinct x), '{}'::text[]) into req_ids
    from jsonb_array_elements_text(r.removed) x;
    if coalesce(array_length(req_ids, 1), 0) > 30 then raise exception 'pedido_invalido'; end if;

    select
      coalesce(jsonb_agg(jsonb_build_object('id', ing->>'id', 'name', ing->>'name')), '[]'::jsonb),
      count(*)
    into removed_json, matched
    from jsonb_array_elements(coalesce(m.ingredients, '[]'::jsonb)) ing
    where ing->>'id' = any(req_ids)
      and coalesce((ing->>'removable')::boolean, false);

    if matched <> coalesce(array_length(req_ids, 1), 0) then
      raise exception 'ingrediente_invalido';
    end if;

    if m.stock is not null then update menu_items set stock = stock - r.qty where id = m.id; end if;
    insert into order_items(order_id, item_id, name, unit_price_cents, qty, station, removed)
    values (o, m.id, m.name, m.price_cents, r.qty, m.station, removed_json);
    total := total + m.price_cents * r.qty;
  end loop;

  update orders set total_cents = total where id = o;
  return o;
end $$;

-- ============================================================
-- 5. Transiciones de estado con permisos según rol y flujo
-- ============================================================
create or replace function set_order_status(p_order uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; mode text;
begin
  select * into o from orders where id = p_order;
  if o.id is null then raise exception 'no_autorizado'; end if;
  select kitchen_mode into mode from locals where id = o.local_id;

  if p_status not in ('new', 'preparing', 'ready', 'delivered', 'cancelled') then
    raise exception 'estado_invalido';
  end if;
  if p_status = o.status then return; end if;
  if o.status in ('delivered', 'cancelled') then raise exception 'estado_invalido'; end if;

  -- Solo se avanza en orden. La aprobación de caja convierte pending → new.
  if not (
    (o.status = 'pending' and p_status in ('new', 'cancelled')) or
    (o.status = 'new' and p_status in ('preparing', 'cancelled')) or
    (o.status = 'preparing' and p_status in ('ready', 'cancelled')) or
    (o.status = 'ready' and p_status in ('delivered', 'cancelled'))
  ) then
    raise exception 'estado_invalido';
  end if;

  -- Aprobación previa del pedido: solo dueño o caja.
  if o.status = 'pending' then
    if not is_staff(o.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  -- Anulación.
  elsif p_status = 'cancelled' then
    if mode = 'simple' then
      if not is_staff(o.local_id, array['owner', 'kitchen', 'chef', 'waiter']) then raise exception 'no_autorizado'; end if;
    else
      if not is_staff(o.local_id, array['owner', 'chef']) then raise exception 'no_autorizado'; end if;
    end if;

  -- Empezar a preparar.
  elsif p_status = 'preparing' then
    if mode = 'simple' then
      if not is_staff(o.local_id, array['owner', 'kitchen', 'chef', 'waiter']) then raise exception 'no_autorizado'; end if;
    else
      if not is_staff(o.local_id, array['owner', 'kitchen', 'chef']) then raise exception 'no_autorizado'; end if;
    end if;

  -- Aprobar que está listo.
  elsif p_status = 'ready' then
    if mode = 'simple' then
      if not is_staff(o.local_id, array['owner', 'kitchen', 'chef', 'waiter']) then raise exception 'no_autorizado'; end if;
    else
      if not is_staff(o.local_id, array['owner', 'chef']) then raise exception 'no_autorizado'; end if;
    end if;

  -- Confirmar entrega.
  elsif p_status = 'delivered' then
    if mode = 'simple' then
      if not is_staff(o.local_id, array['owner', 'kitchen', 'chef', 'waiter']) then raise exception 'no_autorizado'; end if;
    else
      if not is_staff(o.local_id, array['owner', 'waiter']) then raise exception 'no_autorizado'; end if;
    end if;
  end if;

  if p_status = 'cancelled' then
    update menu_items m set stock = m.stock + oi.qty
    from order_items oi
    where oi.order_id = o.id and oi.item_id = m.id and m.stock is not null;
  end if;

  update orders set
    status = p_status,
    approved_by = case when o.status = 'pending' and p_status = 'new' then auth.uid() else approved_by end,
    approved_at = case when o.status = 'pending' and p_status = 'new' then now() else approved_at end,
    ready_by = case when p_status = 'ready' then auth.uid() else ready_by end,
    ready_at = case when p_status = 'ready' then now() else ready_at end,
    delivered_by = case when p_status = 'delivered' then auth.uid() else delivered_by end,
    delivered_at = case when p_status = 'delivered' then now() else delivered_at end
  where id = o.id;
end $$;

-- Las sesiones con pedidos pendientes tampoco se cierran solas.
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
        where o.session_id = s.id and o.status in ('pending', 'new', 'preparing', 'ready')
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

-- ============================================================
-- 6. Permisos
-- ============================================================
revoke execute on function set_order_status(uuid, text),
  add_staff(uuid, text, text),
  expire_stale_sessions(uuid)
from public;
grant execute on function set_order_status(uuid, text),
  add_staff(uuid, text, text),
  expire_stale_sessions(uuid)
to authenticated;
