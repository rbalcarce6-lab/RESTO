-- Restaurante QR · núcleo multi-local con seguridad en el servidor
create table locals(
 id uuid primary key default gen_random_uuid(),
 name text not null,
 slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
 auto_open boolean not null default false,   -- true: el primer escaneo abre la mesa (menos seguro)
 queue_seconds int not null default 60,      -- demora extra estimada por cada pedido en cola
 created_at timestamptz not null default now());
create table staff(
 user_id uuid not null references auth.users on delete cascade,
 local_id uuid not null references locals on delete cascade,
 role text not null check (role in ('owner','cashier','kitchen','waiter')),
 primary key (user_id, local_id));
create table tables(
 id uuid primary key default gen_random_uuid(),
 local_id uuid not null references locals on delete cascade,
 number int not null check (number > 0),
 unique (local_id, number));
create table table_sessions(
 id uuid primary key default gen_random_uuid(),
 token uuid not null unique default gen_random_uuid(),
 local_id uuid not null references locals on delete cascade,
 table_id uuid not null references tables on delete cascade,
 status text not null default 'open' check (status in ('open','closed')),
 opened_at timestamptz not null default now(),
 closed_at timestamptz);
create unique index one_open_session_per_table on table_sessions(table_id) where status = 'open';
create table menu_items(
 id uuid primary key default gen_random_uuid(),
 local_id uuid not null references locals on delete cascade,
 name text not null,
 description text not null default '',
 price_cents int not null check (price_cents >= 0),
 station text not null default 'cocina',
 available boolean not null default true,
 stock int check (stock >= 0),               -- null = sin control de stock
 prep_seconds int not null default 600,
 sort int not null default 0);
create table orders(
 id uuid primary key default gen_random_uuid(),
 local_id uuid not null references locals on delete cascade,
 session_id uuid not null references table_sessions on delete cascade,
 table_id uuid not null references tables,
 client_key text not null,
 status text not null default 'new' check (status in ('new','preparing','ready','delivered','cancelled')),
 note text not null default '',
 total_cents int not null default 0,
 created_at timestamptz not null default now(),   -- hora del servidor
 unique (session_id, client_key));
create table order_items(
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references orders on delete cascade,
 item_id uuid references menu_items on delete set null,
 name text not null,
 unit_price_cents int not null,
 qty int not null check (qty between 1 and 50),
 station text not null);
create table payments(
 id uuid primary key default gen_random_uuid(),
 local_id uuid not null references locals on delete cascade,
 session_id uuid not null references table_sessions on delete cascade,
 method text not null check (method in ('qr','card','cash')),
 amount_cents int not null check (amount_cents > 0),
 status text not null default 'pending' check (status in ('pending','paid','failed','refunded')),
 provider_ref text,
 confirmed_by uuid,
 confirmed_at timestamptz,
 created_at timestamptz not null default now());

create function is_staff(p_local uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from staff where user_id = auth.uid() and local_id = p_local and role = any(p_roles)) $$;

-- RLS: el personal lee su local; NADIE escribe directo (todo pasa por las funciones de abajo)
alter table locals enable row level security;
alter table staff enable row level security;
alter table order_items enable row level security;
do $$ declare t text; begin
 foreach t in array array['tables','table_sessions','menu_items','orders','payments'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy staff_read on %I for select using (is_staff(local_id, array[''owner'',''cashier'',''kitchen'',''waiter'']))', t);
 end loop; end $$;
create policy locals_read on locals for select using (is_staff(id, array['owner','cashier','kitchen','waiter']));
create policy locals_update on locals for update using (is_staff(id, array['owner'])) with check (is_staff(id, array['owner']));
create policy staff_self on staff for select using (user_id = auth.uid());
create policy items_read on order_items for select using (exists (select 1 from orders o where o.id = order_id and is_staff(o.local_id, array['owner','cashier','kitchen','waiter'])));
create policy menu_owner on menu_items for all using (is_staff(local_id, array['owner'])) with check (is_staff(local_id, array['owner']));
create policy tables_owner on tables for all using (is_staff(local_id, array['owner'])) with check (is_staff(local_id, array['owner']));
revoke all on locals, staff, tables, table_sessions, menu_items, orders, order_items, payments from anon;

-- Onboarding: cada restaurante crea su local y queda como dueño
create function create_local(p_name text, p_slug text, p_tables int default 10) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
 if auth.uid() is null then raise exception 'no_autenticado'; end if;
 insert into locals(name, slug) values (left(p_name, 80), p_slug) returning id into v;
 insert into staff values (auth.uid(), v, 'owner');
 insert into tables(local_id, number) select v, g from generate_series(1, greatest(1, least(p_tables, 200))) g;
 return v; end $$;

-- ETA: demora de preparación del pedido + cola de pedidos anteriores - tiempo transcurrido
create function order_eta(p_order uuid) returns int
language sql stable security definer set search_path = public as $$
 select greatest(0, (
  coalesce((select max(coalesce(mi.prep_seconds, 600)) from order_items oi left join menu_items mi on mi.id = oi.item_id where oi.order_id = o.id), 600)
  + l.queue_seconds * (select count(*) from orders q where q.local_id = o.local_id and q.status in ('new','preparing') and q.created_at < o.created_at)
  - extract(epoch from now() - o.created_at))::int)
 from orders o join locals l on l.id = o.local_id where o.id = p_order $$;

-- ===== Cliente (anónimo): solo con el token de la sesión de mesa =====
create function join_table(p_slug text, p_table int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l locals; t tables; s table_sessions;
begin
 select * into l from locals where slug = p_slug;
 select * into t from tables where local_id = l.id and number = p_table;
 if l.id is null or t.id is null then raise exception 'mesa_inexistente'; end if;
 select * into s from table_sessions where table_id = t.id and status = 'open';
 if s.id is null then
  if not l.auto_open then raise exception 'mesa_cerrada'; end if;
  insert into table_sessions(local_id, table_id) values (l.id, t.id) on conflict (table_id) where status = 'open' do nothing;
  select * into s from table_sessions where table_id = t.id and status = 'open';
 end if;
 return jsonb_build_object('token', s.token, 'local', l.name, 'table', t.number); end $$;

create function get_menu(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'description', description, 'price_cents', price_cents,
   'available', available and (stock is null or stock > 0)) order by sort, name), '[]'::jsonb)
 from menu_items where local_id = (select local_id from table_sessions where token = p_token and status = 'open') $$;

-- Los precios y totales los calcula el SERVIDOR; el cliente solo manda ids y cantidades
create function create_order(p_token uuid, p_client_key text, p_items jsonb, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare s table_sessions; o uuid; total int := 0; r record; m menu_items;
begin
 select * into s from table_sessions where token = p_token and status = 'open';
 if s.id is null then raise exception 'mesa_cerrada'; end if;
 select id into o from orders where session_id = s.id and client_key = p_client_key;
 if o is not null then return o; end if;   -- idempotente: reintentos no duplican
 if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 40 then raise exception 'pedido_invalido'; end if;
 if (select count(*) from orders where session_id = s.id) >= 50 then raise exception 'limite_pedidos'; end if;
 insert into orders(local_id, session_id, table_id, client_key, note)
  values (s.local_id, s.id, s.table_id, left(p_client_key, 64), left(coalesce(p_note, ''), 300)) returning id into o;
 for r in select (e->>'id')::uuid as id, (e->>'qty')::int as qty from jsonb_array_elements(p_items) e loop
  if r.qty is null or r.qty not between 1 and 50 then raise exception 'cantidad_invalida'; end if;
  select * into m from menu_items where id = r.id and local_id = s.local_id for update;
  if m.id is null or not m.available or (m.stock is not null and m.stock < r.qty) then raise exception 'sin_stock:%', coalesce(m.name, '?'); end if;
  if m.stock is not null then update menu_items set stock = stock - r.qty where id = m.id; end if;
  insert into order_items(order_id, item_id, name, unit_price_cents, qty, station) values (o, m.id, m.name, m.price_cents, r.qty, m.station);
  total := total + m.price_cents * r.qty;
 end loop;
 update orders set total_cents = total where id = o;
 return o; end $$;

create function get_session(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s table_sessions; res jsonb;
begin
 select * into s from table_sessions where token = p_token;
 if s.id is null then raise exception 'sesion_invalida'; end if;
 select jsonb_build_object(
  'status', s.status,
  'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'total_cents', o.total_cents,
     'eta_seconds', case when o.status in ('new','preparing') then order_eta(o.id) end,
     'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty)) from order_items i where i.order_id = o.id)) order by o.created_at)
    from orders o where o.session_id = s.id and o.status <> 'cancelled'), '[]'::jsonb),
  'total_cents', coalesce((select sum(total_cents) from orders where session_id = s.id and status <> 'cancelled'), 0),
  'paid_cents', coalesce((select sum(amount_cents) from payments where session_id = s.id and status = 'paid'), 0),
  'pending', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'method', method, 'amount_cents', amount_cents)) from payments where session_id = s.id and status = 'pending'), '[]'::jsonb))
 into res;
 return res; end $$;

create function request_payment(p_token uuid, p_method text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s table_sessions; due bigint; pid uuid;
begin
 if p_method not in ('qr','card','cash') then raise exception 'metodo_invalido'; end if;
 select * into s from table_sessions where token = p_token and status = 'open';
 if s.id is null then raise exception 'mesa_cerrada'; end if;
 due := coalesce((select sum(total_cents) from orders where session_id = s.id and status <> 'cancelled'), 0)
      - coalesce((select sum(amount_cents) from payments where session_id = s.id and status = 'paid'), 0);
 if due <= 0 then raise exception 'nada_para_pagar'; end if;
 update payments set status = 'failed' where session_id = s.id and status = 'pending';
 insert into payments(local_id, session_id, method, amount_cents) values (s.local_id, s.id, p_method, due) returning id into pid;
 return pid; end $$;

-- ===== Personal (autenticado y con rol) =====
create function open_table(p_table uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t tables; sid uuid;
begin
 select * into t from tables where id = p_table;
 if t.id is null or not is_staff(t.local_id, array['owner','cashier','waiter']) then raise exception 'no_autorizado'; end if;
 insert into table_sessions(local_id, table_id) values (t.local_id, t.id) on conflict (table_id) where status = 'open' do nothing;
 select id into sid from table_sessions where table_id = t.id and status = 'open';
 return sid; end $$;

create function set_order_status(p_order uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
 select * into o from orders where id = p_order;
 if o.id is null or not is_staff(o.local_id, array['owner','kitchen','waiter']) then raise exception 'no_autorizado'; end if;
 if p_status not in ('preparing','ready','delivered','cancelled') then raise exception 'estado_invalido'; end if;
 if p_status = 'cancelled' and o.status <> 'cancelled' then
  update menu_items m set stock = m.stock + oi.qty from order_items oi where oi.order_id = o.id and oi.item_id = m.id and m.stock is not null;
 end if;
 update orders set status = p_status where id = p_order; end $$;

-- Cobro en efectivo/posnet confirmado por Caja, o por el webhook de la pasarela (service_role)
create function confirm_payment(p_payment uuid, p_ref text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
 select * into p from payments where id = p_payment;
 if p.id is null then raise exception 'pago_inexistente'; end if;
 if coalesce(auth.role(), '') <> 'service_role' and not is_staff(p.local_id, array['owner','cashier']) then raise exception 'no_autorizado'; end if;
 if p.status <> 'pending' then raise exception 'pago_no_pendiente'; end if;
 update payments set status = 'paid', provider_ref = p_ref, confirmed_by = auth.uid(), confirmed_at = now() where id = p.id; end $$;

create function close_session(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s table_sessions; due bigint;
begin
 select * into s from table_sessions where id = p_session;
 if s.id is null or not is_staff(s.local_id, array['owner','cashier','waiter']) then raise exception 'no_autorizado'; end if;
 due := coalesce((select sum(total_cents) from orders where session_id = s.id and status <> 'cancelled'), 0)
      - coalesce((select sum(amount_cents) from payments where session_id = s.id and status = 'paid'), 0);
 if due > 0 and not is_staff(s.local_id, array['owner']) then raise exception 'saldo_pendiente'; end if;
 update table_sessions set status = 'closed', closed_at = now() where id = s.id;
 update payments set status = 'failed' where session_id = s.id and status = 'pending'; end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function is_staff(uuid, text[]) to authenticated;
grant execute on function join_table(text, int), get_menu(uuid), create_order(uuid, text, jsonb, text), get_session(uuid), request_payment(uuid, text) to anon, authenticated;
grant execute on function create_local(text, text, int), open_table(uuid), set_order_status(uuid, text), confirm_payment(uuid, text), close_session(uuid) to authenticated;

alter publication supabase_realtime add table orders, order_items, payments, table_sessions;
