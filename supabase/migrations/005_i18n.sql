-- Restaurante QR · 005
-- Carta multiidioma: inglés, francés e italiano.
-- Ejecutar DESPUÉS de 004_ingredients.sql.

-- ============================================================
-- 1. Columnas nuevas
-- ============================================================
-- Idiomas habilitados por local (además del español, que siempre está).
alter table locals
  add column if not exists menu_languages text[] not null default '{}'::text[];

-- Traducciones de las categorías: {"Parrilla": {"en": "Grill", "fr": "Grillades", ...}}
alter table locals
  add column if not exists category_translations jsonb not null default '{}'::jsonb;

-- Traducciones de cada plato: {"en": {"name": "...", "description": "...", "ingredients": {...}}}
alter table menu_items
  add column if not exists translations jsonb not null default '{}'::jsonb;

alter table locals drop constraint if exists locals_menu_languages_valid;
alter table locals add constraint locals_menu_languages_valid
  check (menu_languages <@ array['en', 'fr', 'it']::text[]);

alter table locals drop constraint if exists locals_category_translations_object;
alter table locals add constraint locals_category_translations_object
  check (jsonb_typeof(category_translations) = 'object');

alter table menu_items drop constraint if exists menu_items_translations_object;
alter table menu_items add constraint menu_items_translations_object
  check (jsonb_typeof(translations) = 'object');

-- ============================================================
-- 2. La carta devuelve las traducciones de cada plato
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
    'ingredients', coalesce(ingredients, '[]'::jsonb),
    'translations', coalesce(translations, '{}'::jsonb)
  ) order by sort, name), '[]'::jsonb)
  from menu_items
  where local_id = (select local_id from table_sessions where token = p_token and status = 'open')
$$;

-- ============================================================
-- 3. La sesión devuelve los idiomas, las categorías traducidas
--    y el id del plato en cada renglón del pedido.
-- ============================================================
create or replace function get_session(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s table_sessions; res jsonb;
begin
  select * into s from table_sessions where token = p_token;
  if s.id is null then raise exception 'sesion_invalida'; end if;

  select jsonb_build_object(
    'status', s.status,
    'languages', coalesce((
      select to_jsonb(l.menu_languages) from locals l where l.id = s.local_id
    ), '[]'::jsonb),
    'categories', coalesce((
      select l.category_translations from locals l where l.id = s.local_id
    ), '{}'::jsonb),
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
            'item_id', i.item_id,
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

-- ============================================================
-- 4. Permisos
-- ============================================================
revoke execute on function get_menu(uuid), get_session(uuid) from public;
grant execute on function get_menu(uuid), get_session(uuid) to anon, authenticated;
