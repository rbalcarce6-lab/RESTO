-- Restaurante QR · 006
-- Reseñas de los clientes después de pagar la cuenta.
-- Ejecutar DESPUÉS de 005_i18n.sql.

-- ============================================================
-- 1. Tabla de reseñas (una por mesa / sesión)
-- ============================================================
create table if not exists reviews(
  id uuid primary key default gen_random_uuid(),
  local_id uuid not null references locals on delete cascade,
  session_id uuid not null references table_sessions on delete cascade,
  table_number int,
  rating int not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id)
);
create index if not exists reviews_local_created_idx on reviews(local_id, created_at desc);

alter table reviews enable row level security;
drop policy if exists reviews_read on reviews;
create policy reviews_read on reviews for select
  using (is_staff(local_id, array['owner','cashier']));

revoke all on reviews from anon, authenticated;
grant select on reviews to authenticated;

-- ============================================================
-- 2. El cliente deja su reseña con el token de la mesa.
--    Solo se puede cuando la cuenta ya está paga.
-- ============================================================
create or replace function submit_review(
  p_token uuid,
  p_rating int,
  p_comment text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s table_sessions;
  due bigint;
  c text;
  tn int;
  r reviews;
begin
  select * into s from table_sessions where token = p_token;
  if s.id is null then raise exception 'sesion_invalida'; end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'puntuacion_invalida';
  end if;

  if not exists (
    select 1 from orders
    where session_id = s.id and status <> 'cancelled'
  ) then
    raise exception 'sin_pedidos';
  end if;

  due := coalesce((
    select sum(total_cents) from orders
    where session_id = s.id and status <> 'cancelled'
  ), 0) - coalesce((
    select sum(amount_cents) from payments
    where session_id = s.id and status = 'paid'
  ), 0);
  if due > 0 then raise exception 'cuenta_abierta'; end if;

  c := nullif(btrim(coalesce(p_comment, '')), '');
  if c is not null and char_length(c) > 500 then
    raise exception 'comentario_largo';
  end if;

  select number into tn from tables where id = s.table_id;

  insert into reviews(local_id, session_id, table_number, rating, comment)
  values (s.local_id, s.id, tn, p_rating, c)
  on conflict (session_id) do update
    set rating = excluded.rating,
        comment = excluded.comment,
        updated_at = now()
  returning * into r;

  return jsonb_build_object(
    'rating', r.rating,
    'comment', r.comment,
    'created_at', r.created_at
  );
end $$;

revoke execute on function submit_review(uuid, int, text) from public;
grant execute on function submit_review(uuid, int, text) to anon, authenticated;

-- ============================================================
-- 3. get_session devuelve la reseña existente (si ya la dejaron)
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
    'review', (
      select jsonb_build_object(
        'rating', r.rating,
        'comment', r.comment,
        'created_at', r.created_at
      )
      from reviews r where r.session_id = s.id
    ),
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

revoke execute on function get_session(uuid) from public;
grant execute on function get_session(uuid) to anon, authenticated;
