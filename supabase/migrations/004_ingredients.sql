-- Restaurante QR · 004
-- Ingredientes removibles por plato.
-- Ejecutar DESPUÉS de 003_payments.sql.

-- ============================================================
-- 1. Columnas nuevas
-- ============================================================
alter table menu_items
  add column if not exists ingredients jsonb not null default '[]'::jsonb;

alter table order_items
  add column if not exists removed jsonb not null default '[]'::jsonb;

alter table menu_items drop constraint if exists menu_items_ingredients_array;
alter table menu_items
  add constraint menu_items_ingredients_array check (jsonb_typeof(ingredients) = 'array');

alter table order_items drop constraint if exists order_items_removed_array;
alter table order_items
  add constraint order_items_removed_array check (jsonb_typeof(removed) = 'array');

-- ============================================================
-- 2. La carta devuelve los ingredientes de cada plato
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
    'image_path', image_path,
    'ingredients', coalesce(ingredients, '[]'::jsonb)
  ) order by sort, name), '[]'::jsonb)
  from menu_items
  where local_id = (select local_id from table_sessions where token = p_token and status = 'open')
$$;

-- ============================================================
-- 3. El pedido guarda una copia de lo que el cliente sacó
-- ============================================================
create or replace function create_order(p_token uuid, p_client_key text, p_items jsonb, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s table_sessions; o uuid; total int := 0; r record; m menu_items; ck text;
  req_ids text[]; removed_json jsonb; matched int;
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

    -- Validar que cada ingrediente pedido exista y se pueda sacar.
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
-- 4. El cliente ve las modificaciones de cada pedido
-- ============================================================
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
    'online', coalesce((
      select l.online_payments from locals l where l.id = s.local_id
    ), false),
    'call', s.call_at is not null,
    'bill', s.bill_at is not null,
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'status', o.status,
        'total_cents', o.total_cents,
        'eta_seconds', case when o.status in ('new', 'preparing') then order_eta(o.id) end,
        'items', (
          select jsonb_agg(jsonb_build_object(
            'name', i.name,
            'qty', i.qty,
            'removed', coalesce(i.removed, '[]'::jsonb)
          ))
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
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'method', method,
        'provider', provider,
        'amount_cents', amount_cents,
        'checkout_url', checkout_url
      ) order by created_at)
      from payments where session_id = s.id and status = 'pending'
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;
