-- Restaurante QR · 009
-- Caja diaria/por turno, movimientos, arqueo y reportes contables.
-- Ejecutar DESPUÉS de 008_owner_pin.sql.
--
-- Criterios:
--  - Una caja abierta por local a la vez.
--  - Al abrir caja se abren todas las mesas del local; al cerrar se cierran todas.
--  - Mientras la caja está abierta, el QR puede abrir/reabrir mesas automáticamente.
--  - El cierre se bloquea si hay mesas abiertas con saldo o pedidos activos.
--  - El módulo se activa para el local la primera vez que se abre una caja:
--    desde ese momento el QR y los cobros en efectivo exigen una caja abierta.
--    Los locales que todavía no usaron caja siguen funcionando como antes.

-- ============================================================
-- 1. Tablas de caja
-- ============================================================
create table if not exists cash_sessions(
  id uuid primary key default gen_random_uuid(),
  local_id uuid not null references locals on delete cascade,
  status text not null default 'open' check (status in ('open', 'closed')),
  opening_cents int not null default 0 check (opening_cents >= 0),
  expected_cents int,
  counted_cents int check (counted_cents is null or counted_cents >= 0),
  difference_cents int,
  cash_sales_cents int,
  deposits_cents int,
  expenses_cents int,
  withdrawals_cents int,
  methods jsonb check (methods is null or jsonb_typeof(methods) = 'array'),
  tables_closed int,
  note text not null default '',
  closing_note text not null default '',
  opened_by uuid references auth.users on delete set null,
  opened_at timestamptz not null default now(),
  closed_by uuid references auth.users on delete set null,
  closed_at timestamptz
);

create unique index if not exists one_open_cash_session_per_local
  on cash_sessions(local_id) where status = 'open';
create index if not exists cash_sessions_local_opened_idx
  on cash_sessions(local_id, opened_at desc);
create index if not exists cash_sessions_local_closed_idx
  on cash_sessions(local_id, closed_at desc) where status = 'closed';

create table if not exists cash_movements(
  id uuid primary key default gen_random_uuid(),
  local_id uuid not null references locals on delete cascade,
  cash_session_id uuid not null references cash_sessions on delete cascade,
  kind text not null check (kind in ('expense', 'withdrawal', 'deposit')),
  amount_cents int not null check (amount_cents > 0),
  description text not null default '',
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  voided_by uuid references auth.users on delete set null,
  voided_at timestamptz
);

create index if not exists cash_movements_session_idx
  on cash_movements(cash_session_id, created_at);
create index if not exists cash_movements_local_idx
  on cash_movements(local_id);

alter table cash_sessions enable row level security;
alter table cash_movements enable row level security;

drop policy if exists cash_sessions_read on cash_sessions;
create policy cash_sessions_read on cash_sessions for select
  using (is_staff(local_id, array['owner', 'cashier']));

drop policy if exists cash_movements_read on cash_movements;
create policy cash_movements_read on cash_movements for select
  using (is_staff(local_id, array['owner', 'cashier']));

revoke all on cash_sessions, cash_movements from anon, authenticated;
grant select on cash_sessions, cash_movements to authenticated;

-- ============================================================
-- 2. Vínculo de pagos con la caja y categoría histórica por ítem
-- ============================================================
alter table payments
  add column if not exists cash_session_id uuid references cash_sessions on delete set null;

create index if not exists payments_cash_session_idx
  on payments(cash_session_id) where cash_session_id is not null;

alter table order_items
  add column if not exists category text not null default '';

update order_items oi
set category = coalesce(m.category, '')
from menu_items m
where oi.item_id = m.id and oi.category = '';

create index if not exists order_items_category_idx on order_items(category);

-- Guarda la categoría del plato al momento de la venta (los reportes no cambian
-- si después se recategoriza o elimina el plato).
create or replace function _set_order_item_category() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(new.category, '') = '' and new.item_id is not null then
    select coalesce(category, '') into new.category from menu_items where id = new.item_id;
    new.category := coalesce(new.category, '');
  end if;
  return new;
end $$;

drop trigger if exists order_items_category on order_items;
create trigger order_items_category
before insert on order_items
for each row execute function _set_order_item_category();

revoke execute on function _set_order_item_category() from public, anon, authenticated;

-- ============================================================
-- 3. Cálculos internos de caja
-- ============================================================
-- Efectivo esperado = fondo inicial + ventas en efectivo del turno + aportes - gastos - retiros.
create or replace function _cash_expected_cents(p_cash_session uuid) returns int
language sql stable security definer set search_path = public as $$
  select (cs.opening_cents
    + coalesce((
        select sum(p.amount_cents) from payments p
        where p.local_id = cs.local_id
          and p.method = 'cash' and p.status = 'paid'
          and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
          and (cs.closed_at is null or coalesce(p.confirmed_at, p.created_at) <= cs.closed_at)
      ), 0)
    + coalesce((
        select sum(m.amount_cents) from cash_movements m
        where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'deposit'
      ), 0)
    - coalesce((
        select sum(m.amount_cents) from cash_movements m
        where m.cash_session_id = cs.id and m.voided_at is null and m.kind in ('expense', 'withdrawal')
      ), 0)
  )::int
  from cash_sessions cs where cs.id = p_cash_session;
$$;

-- Totales por medio de pago dentro de la ventana de la caja.
create or replace function _cash_session_methods(p_cash_session uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'method', x.method, 'count', x.n, 'total_cents', x.total
  ) order by x.total desc), '[]'::jsonb)
  from (
    select p.method, count(*)::int as n, coalesce(sum(p.amount_cents), 0)::int as total
    from cash_sessions cs
    join payments p on p.local_id = cs.local_id
      and p.status = 'paid'
      and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
      and (cs.closed_at is null or coalesce(p.confirmed_at, p.created_at) <= cs.closed_at)
    where cs.id = p_cash_session
    group by p.method
  ) x;
$$;

-- Mesas abiertas que impiden cerrar la caja.
create or replace function _cash_session_blockers(p_cash_session uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'session_id', b.session_id,
    'table_number', b.table_number,
    'debt_cents', b.debt_cents,
    'active_orders', b.active_orders
  ) order by b.table_number), '[]'::jsonb)
  from (
    select s.id as session_id,
           t.number as table_number,
           coalesce((
             select sum(o.total_cents) from orders o
             where o.session_id = s.id and o.status <> 'cancelled'
           ), 0) - coalesce((
             select sum(p.amount_cents) from payments p
             where p.session_id = s.id and p.status = 'paid'
           ), 0) as debt_cents,
           (
             select count(*) from orders o
             where o.session_id = s.id and o.status in ('pending', 'new', 'preparing', 'ready')
           )::int as active_orders
    from cash_sessions cs
    join table_sessions s on s.local_id = cs.local_id and s.status = 'open'
    join tables t on t.id = s.table_id
    where cs.id = p_cash_session
  ) b
  where b.debt_cents > 0 or b.active_orders > 0;
$$;

revoke execute on function _cash_expected_cents(uuid),
  _cash_session_methods(uuid),
  _cash_session_blockers(uuid)
from public, anon, authenticated;

-- ============================================================
-- 4. Abrir y cerrar caja
-- ============================================================
create or replace function open_cash_session(
  p_local uuid,
  p_opening_cents int,
  p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l uuid;
  v cash_sessions;
  before_count int;
  after_count int;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  if not is_staff(p_local, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;
  if p_opening_cents is null or p_opening_cents < 0 or p_opening_cents > 100000000 then
    raise exception 'monto_invalido';
  end if;

  -- Serializa aperturas del mismo local.
  select id into l from locals where id = p_local for update;
  if l is null then raise exception 'local_inexistente'; end if;
  if exists (select 1 from cash_sessions where local_id = p_local and status = 'open') then
    raise exception 'caja_ya_abierta';
  end if;

  select count(*) into before_count
  from table_sessions where local_id = p_local and status = 'open';

  insert into cash_sessions(local_id, opening_cents, note, opened_by)
  values (p_local, p_opening_cents, left(coalesce(p_note, ''), 500), auth.uid())
  returning * into v;

  -- Abre todas las mesas del local de una sola vez.
  insert into table_sessions(local_id, table_id)
  select p_local, t.id
  from tables t
  where t.local_id = p_local
    and not exists (
      select 1 from table_sessions s where s.table_id = t.id and s.status = 'open'
    )
  on conflict (table_id) where status = 'open' do nothing;

  select count(*) into after_count
  from table_sessions where local_id = p_local and status = 'open';

  return jsonb_build_object(
    'ok', true,
    'id', v.id,
    'opened_at', v.opened_at,
    'opening_cents', v.opening_cents,
    'tables_open', after_count,
    'tables_opened', after_count - before_count,
    'expected_cents', v.opening_cents
  );
end $$;

create or replace function close_cash_session(
  p_cash_session uuid,
  p_counted_cents int,
  p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cs cash_sessions;
  v_exp int;
  v_blockers jsonb;
  v_methods jsonb;
  v_cash_sales int;
  v_deposits int;
  v_expenses int;
  v_withdrawals int;
  v_closed_at timestamptz;
  v_tables int;
  v_movements jsonb;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;

  select * into cs from cash_sessions where id = p_cash_session for update;
  if cs.id is null then raise exception 'caja_inexistente'; end if;
  if not is_staff(cs.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;
  if cs.status <> 'open' then raise exception 'caja_no_abierta'; end if;
  if p_counted_cents is null or p_counted_cents < 0 or p_counted_cents > 100000000 then
    raise exception 'monto_invalido';
  end if;

  -- Durante el arqueo se bloquean escrituras de mesas, pedidos y pagos.
  -- Es un bloqueo muy breve y evita que entre un pedido o cobro mientras se cierra.
  lock table table_sessions, orders, payments in share row exclusive mode;

  v_blockers := _cash_session_blockers(cs.id);
  if jsonb_array_length(v_blockers) > 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'mesas_pendientes',
      'blockers', v_blockers
    );
  end if;

  v_closed_at := now();
  v_exp := _cash_expected_cents(cs.id);
  v_methods := _cash_session_methods(cs.id);
  v_cash_sales := coalesce((
    select sum(p.amount_cents) from payments p
    where p.local_id = cs.local_id and p.method = 'cash' and p.status = 'paid'
      and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
      and coalesce(p.confirmed_at, p.created_at) <= v_closed_at
  ), 0)::int;
  v_deposits := coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'deposit'
  ), 0)::int;
  v_expenses := coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'expense'
  ), 0)::int;
  v_withdrawals := coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'withdrawal'
  ), 0)::int;

  -- Cierra todas las mesas del local.
  update table_sessions
  set status = 'closed', closed_at = v_closed_at
  where local_id = cs.local_id and status = 'open';
  get diagnostics v_tables = row_count;

  -- Los cobros pendientes quedan anulados al cerrar la caja.
  update payments set status = 'failed'
  where local_id = cs.local_id and status = 'pending';

  update cash_sessions
  set status = 'closed',
      closed_at = v_closed_at,
      closed_by = auth.uid(),
      expected_cents = v_exp,
      counted_cents = p_counted_cents,
      difference_cents = p_counted_cents - v_exp,
      cash_sales_cents = v_cash_sales,
      deposits_cents = v_deposits,
      expenses_cents = v_expenses,
      withdrawals_cents = v_withdrawals,
      methods = v_methods,
      tables_closed = v_tables,
      closing_note = left(coalesce(p_note, ''), 500)
  where id = cs.id
  returning * into cs;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'kind', m.kind, 'amount_cents', m.amount_cents,
    'description', m.description, 'created_at', m.created_at, 'voided_at', m.voided_at
  ) order by m.created_at desc), '[]'::jsonb)
  into v_movements
  from cash_movements m where m.cash_session_id = cs.id;

  return jsonb_build_object(
    'ok', true,
    'id', cs.id,
    'opened_at', cs.opened_at,
    'closed_at', cs.closed_at,
    'opening_cents', cs.opening_cents,
    'expected_cents', cs.expected_cents,
    'counted_cents', cs.counted_cents,
    'difference_cents', cs.difference_cents,
    'cash_sales_cents', cs.cash_sales_cents,
    'deposits_cents', cs.deposits_cents,
    'expenses_cents', cs.expenses_cents,
    'withdrawals_cents', cs.withdrawals_cents,
    'methods', coalesce(cs.methods, '[]'::jsonb),
    'movements', v_movements,
    'tables_closed', v_tables,
    'note', cs.note,
    'closing_note', cs.closing_note
  );
end $$;

-- ============================================================
-- 5. Movimientos de caja (gastos, retiros y aportes)
-- ============================================================
create or replace function add_cash_movement(
  p_cash_session uuid,
  p_kind text,
  p_amount_cents int,
  p_description text default ''
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cs cash_sessions;
  v_desc text := btrim(coalesce(p_description, ''));
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;

  select * into cs from cash_sessions where id = p_cash_session for update;
  if cs.id is null then raise exception 'caja_inexistente'; end if;
  if not is_staff(cs.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;
  if cs.status <> 'open' then raise exception 'caja_no_abierta'; end if;
  if p_kind is null or p_kind not in ('expense', 'withdrawal', 'deposit') then
    raise exception 'tipo_invalido';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 100000000 then
    raise exception 'monto_invalido';
  end if;
  if length(v_desc) < 2 then raise exception 'descripcion_invalida'; end if;

  insert into cash_movements(local_id, cash_session_id, kind, amount_cents, description, created_by)
  values (cs.local_id, cs.id, p_kind, p_amount_cents, left(v_desc, 200), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function void_cash_movement(p_movement uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  m cash_movements;
  cs cash_sessions;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;

  select * into m from cash_movements where id = p_movement;
  if m.id is null then raise exception 'movimiento_inexistente'; end if;
  if not is_staff(m.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  -- Mismo orden de bloqueo que el cierre: primero la caja, después el movimiento.
  select * into cs from cash_sessions where id = m.cash_session_id for update;
  if cs.id is null then raise exception 'caja_inexistente'; end if;
  if cs.status <> 'open' then raise exception 'caja_no_abierta'; end if;

  select * into m from cash_movements where id = p_movement for update;
  if m.voided_at is not null then raise exception 'movimiento_anulado'; end if;

  update cash_movements
  set voided_at = now(), voided_by = auth.uid()
  where id = m.id;
end $$;

-- ============================================================
-- 6. Consultas de caja
-- ============================================================
create or replace function cash_overview(p_local uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  tz text;
  cs cash_sessions;
  open_json jsonb;
  recent_json jsonb;
  uses boolean;
begin
  if not is_staff(p_local, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  select coalesce(nullif(time_zone, ''), 'America/Argentina/Buenos_Aires')
  into tz from locals where id = p_local;
  if tz is null then raise exception 'local_inexistente'; end if;

  select exists(select 1 from cash_sessions where local_id = p_local) into uses;
  select * into cs from cash_sessions
  where local_id = p_local and status = 'open'
  order by opened_at desc limit 1;

  if cs.id is not null then
    open_json := jsonb_build_object(
      'id', cs.id,
      'opened_at', cs.opened_at,
      'opening_cents', cs.opening_cents,
      'note', cs.note,
      'expected_cents', _cash_expected_cents(cs.id),
      'cash_sales_cents', coalesce((
        select sum(p.amount_cents) from payments p
        where p.local_id = p_local and p.method = 'cash' and p.status = 'paid'
          and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
      ), 0),
      'deposits_cents', coalesce((
        select sum(m.amount_cents) from cash_movements m
        where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'deposit'
      ), 0),
      'expenses_cents', coalesce((
        select sum(m.amount_cents) from cash_movements m
        where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'expense'
      ), 0),
      'withdrawals_cents', coalesce((
        select sum(m.amount_cents) from cash_movements m
        where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'withdrawal'
      ), 0),
      'methods', _cash_session_methods(cs.id),
      'blockers', _cash_session_blockers(cs.id),
      'tables_open', (
        select count(*) from table_sessions s
        where s.local_id = p_local and s.status = 'open'
      ),
      'movements', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id, 'kind', m.kind, 'amount_cents', m.amount_cents,
          'description', m.description, 'created_at', m.created_at,
          'voided_at', m.voided_at
        ) order by m.created_at desc)
        from cash_movements m where m.cash_session_id = cs.id
      ), '[]'::jsonb)
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'opened_at', x.opened_at,
    'closed_at', x.closed_at,
    'opening_cents', x.opening_cents,
    'expected_cents', x.expected_cents,
    'counted_cents', x.counted_cents,
    'difference_cents', x.difference_cents,
    'cash_sales_cents', x.cash_sales_cents,
    'deposits_cents', x.deposits_cents,
    'expenses_cents', x.expenses_cents,
    'withdrawals_cents', x.withdrawals_cents,
    'methods', coalesce(x.methods, '[]'::jsonb)
  ) order by x.closed_at desc), '[]'::jsonb)
  into recent_json
  from (
    select * from cash_sessions
    where local_id = p_local and status = 'closed'
    order by closed_at desc limit 12
  ) x;

  return jsonb_build_object(
    'timezone', tz,
    'uses_cash', uses,
    'open', open_json,
    'recent', recent_json
  );
end $$;

create or replace function cash_sessions_history(p_local uuid, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 30), 200));
  res jsonb;
begin
  if not is_staff(p_local, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'opened_at', x.opened_at,
    'closed_at', x.closed_at,
    'opening_cents', x.opening_cents,
    'expected_cents', x.expected_cents,
    'counted_cents', x.counted_cents,
    'difference_cents', x.difference_cents,
    'cash_sales_cents', x.cash_sales_cents,
    'deposits_cents', x.deposits_cents,
    'expenses_cents', x.expenses_cents,
    'withdrawals_cents', x.withdrawals_cents,
    'methods', coalesce(x.methods, '[]'::jsonb),
    'note', x.note,
    'closing_note', x.closing_note,
    'tables_closed', x.tables_closed
  ) order by x.closed_at desc), '[]'::jsonb)
  into res
  from (
    select * from cash_sessions
    where local_id = p_local and status = 'closed'
    order by closed_at desc
    limit v_limit
  ) x;
  return res;
end $$;

create or replace function cash_session_detail(p_cash_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cs cash_sessions;
  v_expected int;
  v_cash_sales int;
  v_deposits int;
  v_expenses int;
  v_withdrawals int;
  v_methods jsonb;
  v_movements jsonb;
  v_payments jsonb;
  v_diff int;
begin
  select * into cs from cash_sessions where id = p_cash_session;
  if cs.id is null then raise exception 'caja_inexistente'; end if;
  if not is_staff(cs.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;

  v_expected := coalesce(cs.expected_cents, _cash_expected_cents(cs.id));
  v_cash_sales := coalesce(cs.cash_sales_cents, coalesce((
    select sum(p.amount_cents) from payments p
    where p.local_id = cs.local_id and p.method = 'cash' and p.status = 'paid'
      and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
      and (cs.closed_at is null or coalesce(p.confirmed_at, p.created_at) <= cs.closed_at)
  ), 0)::int);
  v_deposits := coalesce(cs.deposits_cents, coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'deposit'
  ), 0)::int);
  v_expenses := coalesce(cs.expenses_cents, coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'expense'
  ), 0)::int);
  v_withdrawals := coalesce(cs.withdrawals_cents, coalesce((
    select sum(m.amount_cents) from cash_movements m
    where m.cash_session_id = cs.id and m.voided_at is null and m.kind = 'withdrawal'
  ), 0)::int);
  v_methods := case when cs.methods is not null then cs.methods else _cash_session_methods(cs.id) end;
  v_diff := coalesce(cs.difference_cents, case when cs.counted_cents is not null then cs.counted_cents - v_expected else null end);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'kind', m.kind, 'amount_cents', m.amount_cents,
    'description', m.description, 'created_at', m.created_at, 'voided_at', m.voided_at
  ) order by m.created_at desc), '[]'::jsonb)
  into v_movements
  from cash_movements m where m.cash_session_id = cs.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'method', p.method, 'amount_cents', p.amount_cents,
    'status', p.status, 'provider', p.provider, 'confirmed_at', p.confirmed_at,
    'table_number', t.number
  ) order by coalesce(p.confirmed_at, p.created_at)), '[]'::jsonb)
  into v_payments
  from payments p
  left join table_sessions s on s.id = p.session_id
  left join tables t on t.id = s.table_id
  where p.local_id = cs.local_id
    and p.status in ('paid', 'refunded')
    and coalesce(p.confirmed_at, p.created_at) >= cs.opened_at
    and coalesce(p.confirmed_at, p.created_at) <= coalesce(cs.closed_at, now());

  return jsonb_build_object(
    'id', cs.id,
    'local_id', cs.local_id,
    'status', cs.status,
    'opened_at', cs.opened_at,
    'closed_at', cs.closed_at,
    'opening_cents', cs.opening_cents,
    'expected_cents', v_expected,
    'counted_cents', cs.counted_cents,
    'difference_cents', v_diff,
    'cash_sales_cents', v_cash_sales,
    'deposits_cents', v_deposits,
    'expenses_cents', v_expenses,
    'withdrawals_cents', v_withdrawals,
    'note', cs.note,
    'closing_note', cs.closing_note,
    'tables_closed', cs.tables_closed,
    'methods', v_methods,
    'movements', v_movements,
    'payments', v_payments
  );
end $$;

-- ============================================================
-- 7. Reporte contable por rango de fechas
-- ============================================================
create or replace function sales_report(
  p_local uuid,
  p_from date,
  p_to date
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  tz text;
  v_start timestamptz;
  v_end timestamptz;
  orders_count bigint;
  items_count bigint;
  sold_cents bigint;
  collected_cents bigint;
  open_debt_cents bigint;
  open_tables bigint;
  cancelled_count bigint;
  cancelled_cents bigint;
  avg_ticket int;
  by_method jsonb;
  by_day jsonb;
  by_category jsonb;
  items jsonb;
  top_items jsonb;
  by_table jsonb;
  by_hour jsonb;
  cash_list jsonb;
  cash_diff bigint;
begin
  if not is_staff(p_local, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;
  if p_from is null or p_to is null then raise exception 'rango_invalido'; end if;
  if p_from > p_to then raise exception 'rango_invalido'; end if;
  if (p_to - p_from) > 366 then raise exception 'rango_invalido'; end if;

  select coalesce(nullif(time_zone, ''), 'America/Argentina/Buenos_Aires')
  into tz from locals where id = p_local;
  if tz is null then raise exception 'local_inexistente'; end if;

  v_start := (p_from::timestamp at time zone tz);
  v_end := ((p_to + 1)::timestamp at time zone tz);

  -- Pedidos vendidos (no cancelados) creados en el rango.
  select count(*),
         coalesce(sum(o.total_cents), 0),
         coalesce(sum((
           select coalesce(sum(oi.qty), 0) from order_items oi where oi.order_id = o.id
         )), 0)
  into orders_count, sold_cents, items_count
  from orders o
  where o.local_id = p_local and o.status <> 'cancelled'
    and o.created_at >= v_start and o.created_at < v_end;

  -- Cobros confirmados en el rango (criterio de caja).
  select coalesce(sum(p.amount_cents), 0)
  into collected_cents
  from payments p
  where p.local_id = p_local and p.status = 'paid'
    and coalesce(p.confirmed_at, p.created_at) >= v_start
    and coalesce(p.confirmed_at, p.created_at) < v_end;

  select count(*), coalesce(sum(o.total_cents), 0)
  into cancelled_count, cancelled_cents
  from orders o
  where o.local_id = p_local and o.status = 'cancelled'
    and o.created_at >= v_start and o.created_at < v_end;

  -- Saldo actual de las mesas abiertas (no depende del rango).
  select coalesce(sum(greatest(0, x.debt)), 0),
         count(*) filter (where x.debt > 0)
  into open_debt_cents, open_tables
  from (
    select s.id,
      coalesce((
        select sum(o.total_cents) from orders o
        where o.session_id = s.id and o.status <> 'cancelled'
      ), 0) - coalesce((
        select sum(p.amount_cents) from payments p
        where p.session_id = s.id and p.status = 'paid'
      ), 0) as debt
    from table_sessions s
    where s.local_id = p_local and s.status = 'open'
  ) x;

  avg_ticket := case when orders_count > 0
    then round(sold_cents::numeric / orders_count)::int
    else 0 end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'method', x.method, 'count', x.n, 'total_cents', x.total
  ) order by x.total desc), '[]'::jsonb)
  into by_method
  from (
    select p.method, count(*)::int as n, coalesce(sum(p.amount_cents), 0)::int as total
    from payments p
    where p.local_id = p_local and p.status = 'paid'
      and coalesce(p.confirmed_at, p.created_at) >= v_start
      and coalesce(p.confirmed_at, p.created_at) < v_end
    group by p.method
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', g.d::date,
    'orders', coalesce(o.n, 0),
    'sold_cents', coalesce(o.sold, 0),
    'collected_cents', coalesce(pay.total, 0)
  ) order by g.d), '[]'::jsonb)
  into by_day
  from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(d)
  left join (
    select (o.created_at at time zone tz)::date as day,
           count(*)::int as n, coalesce(sum(o.total_cents), 0)::int as sold
    from orders o
    where o.local_id = p_local and o.status <> 'cancelled'
      and o.created_at >= v_start and o.created_at < v_end
    group by 1
  ) o on o.day = g.d::date
  left join (
    select (coalesce(p.confirmed_at, p.created_at) at time zone tz)::date as day,
           coalesce(sum(p.amount_cents), 0)::int as total
    from payments p
    where p.local_id = p_local and p.status = 'paid'
      and coalesce(p.confirmed_at, p.created_at) >= v_start
      and coalesce(p.confirmed_at, p.created_at) < v_end
    group by 1
  ) pay on pay.day = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'category', x.category, 'qty', x.qty, 'total_cents', x.total
  ) order by x.total desc), '[]'::jsonb)
  into by_category
  from (
    select coalesce(nullif(oi.category, ''), 'Sin categoría') as category,
           coalesce(sum(oi.qty), 0)::int as qty,
           coalesce(sum(oi.unit_price_cents::bigint * oi.qty), 0)::int as total
    from orders o join order_items oi on oi.order_id = o.id
    where o.local_id = p_local and o.status <> 'cancelled'
      and o.created_at >= v_start and o.created_at < v_end
    group by 1
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'name', x.name, 'category', x.category, 'qty', x.qty,
    'total_cents', x.total, 'avg_unit_cents', x.avg_unit, 'orders', x.orders
  ) order by x.total desc, x.qty desc, x.name), '[]'::jsonb)
  into items
  from (
    select oi.name,
           coalesce(nullif(oi.category, ''), 'Sin categoría') as category,
           coalesce(sum(oi.qty), 0)::int as qty,
           coalesce(sum(oi.unit_price_cents::bigint * oi.qty), 0)::int as total,
           case when sum(oi.qty) > 0
             then round(sum(oi.unit_price_cents::bigint * oi.qty)::numeric / sum(oi.qty))::int
             else 0 end as avg_unit,
           count(distinct oi.order_id)::int as orders
    from orders o join order_items oi on oi.order_id = o.id
    where o.local_id = p_local and o.status <> 'cancelled'
      and o.created_at >= v_start and o.created_at < v_end
    group by oi.name, 2
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'name', x.name, 'qty', x.qty, 'total_cents', x.total
  ) order by x.qty desc, x.total desc), '[]'::jsonb)
  into top_items
  from (
    select oi.name,
           coalesce(sum(oi.qty), 0)::int as qty,
           coalesce(sum(oi.unit_price_cents::bigint * oi.qty), 0)::int as total
    from orders o join order_items oi on oi.order_id = o.id
    where o.local_id = p_local and o.status <> 'cancelled'
      and o.created_at >= v_start and o.created_at < v_end
    group by oi.name
    order by qty desc, total desc
    limit 8
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'table_number', x.table_number, 'orders', x.orders,
    'sold_cents', x.sold_cents, 'collected_cents', x.collected_cents
  ) order by x.table_number), '[]'::jsonb)
  into by_table
  from (
    select t.number as table_number,
           coalesce(o.orders, 0) as orders,
           coalesce(o.sold, 0) as sold_cents,
           coalesce(pay.collected, 0) as collected_cents
    from tables t
    left join (
      select o.table_id, count(*)::int as orders,
             coalesce(sum(o.total_cents), 0)::int as sold
      from orders o
      where o.local_id = p_local and o.status <> 'cancelled'
        and o.created_at >= v_start and o.created_at < v_end
      group by o.table_id
    ) o on o.table_id = t.id
    left join (
      select s.table_id, coalesce(sum(p.amount_cents), 0)::int as collected
      from payments p join table_sessions s on s.id = p.session_id
      where p.local_id = p_local and p.status = 'paid'
        and coalesce(p.confirmed_at, p.created_at) >= v_start
        and coalesce(p.confirmed_at, p.created_at) < v_end
      group by s.table_id
    ) pay on pay.table_id = t.id
    where t.local_id = p_local
      and (o.orders is not null or pay.collected is not null)
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'hour', x.hour, 'orders', x.orders, 'sold_cents', x.sold
  ) order by x.hour), '[]'::jsonb)
  into by_hour
  from (
    select extract(hour from (o.created_at at time zone tz))::int as hour,
           count(*)::int as orders,
           coalesce(sum(o.total_cents), 0)::int as sold
    from orders o
    where o.local_id = p_local and o.status <> 'cancelled'
      and o.created_at >= v_start and o.created_at < v_end
    group by 1
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'opened_at', x.opened_at, 'closed_at', x.closed_at,
    'opening_cents', x.opening_cents, 'expected_cents', x.expected_cents,
    'counted_cents', x.counted_cents, 'difference_cents', x.difference_cents,
    'cash_sales_cents', x.cash_sales_cents, 'deposits_cents', x.deposits_cents,
    'expenses_cents', x.expenses_cents, 'withdrawals_cents', x.withdrawals_cents,
    'methods', coalesce(x.methods, '[]'::jsonb)
  ) order by x.opened_at), '[]'::jsonb),
  coalesce(sum(x.difference_cents), 0)
  into cash_list, cash_diff
  from cash_sessions x
  where x.local_id = p_local and x.status = 'closed'
    and x.closed_at >= v_start and x.closed_at < v_end;

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'timezone', tz,
    'orders_count', orders_count,
    'items_count', items_count,
    'sold_cents', sold_cents,
    'collected_cents', collected_cents,
    'open_debt_cents', open_debt_cents,
    'open_tables', open_tables,
    'cancelled_orders', cancelled_count,
    'cancelled_cents', cancelled_cents,
    'avg_ticket_cents', avg_ticket,
    'by_method', by_method,
    'by_day', by_day,
    'by_category', by_category,
    'items', items,
    'top_items', top_items,
    'by_table', by_table,
    'by_hour', by_hour,
    'cash_sessions', cash_list,
    'cash_difference_cents', cash_diff
  );
end $$;

-- ============================================================
-- 8. El QR y las mesas respetan la caja
-- ============================================================
create or replace function join_table(p_slug text, p_table int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l locals; t tables; s table_sessions;
  uses_cash boolean;
  cash_open uuid;
begin
  select * into l from locals where slug = p_slug;
  select * into t from tables where local_id = l.id and number = p_table;
  if l.id is null or t.id is null then raise exception 'mesa_inexistente'; end if;

  select exists(select 1 from cash_sessions where local_id = l.id) into uses_cash;
  if uses_cash then
    -- Bloqueo compartido sobre la caja abierta: impide que se cierre mientras
    -- se abre/reabre una mesa desde el QR.
    select id into cash_open from cash_sessions
    where local_id = l.id and status = 'open'
    order by opened_at desc limit 1
    for share;
    if cash_open is null then raise exception 'caja_cerrada'; end if;
  end if;

  select * into s from table_sessions where table_id = t.id and status = 'open';
  if s.id is null then
    if not uses_cash and not l.auto_open then raise exception 'mesa_cerrada'; end if;

    insert into table_sessions(local_id, table_id) values (l.id, t.id)
    on conflict (table_id) where status = 'open' do nothing;
    select * into s from table_sessions where table_id = t.id and status = 'open';
  end if;
  return jsonb_build_object('token', s.token, 'local', l.name, 'table', t.number);
end $$;

create or replace function open_table(p_table uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  t tables;
  sid uuid;
  uses_cash boolean;
  cash_open uuid;
begin
  select * into t from tables where id = p_table;
  if t.id is null or not is_staff(t.local_id, array['owner', 'cashier', 'waiter']) then
    raise exception 'no_autorizado';
  end if;

  select exists(select 1 from cash_sessions where local_id = t.local_id) into uses_cash;
  if uses_cash then
    select id into cash_open from cash_sessions
    where local_id = t.local_id and status = 'open'
    order by opened_at desc limit 1
    for share;
    if cash_open is null then raise exception 'caja_cerrada'; end if;
  end if;

  insert into table_sessions(local_id, table_id) values (t.local_id, t.id)
  on conflict (table_id) where status = 'open' do nothing;
  select id into sid from table_sessions where table_id = t.id and status = 'open';
  return sid;
end $$;

-- ============================================================
-- 9. Confirmación de pagos: bloqueo y caja abierta para efectivo
-- ============================================================
create or replace function confirm_payment(p_payment uuid, p_ref text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  p payments;
  cs uuid;
begin
  select * into p from payments where id = p_payment;
  if p.id is null then raise exception 'pago_inexistente'; end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not is_staff(p.local_id, array['owner', 'cashier']) then
    raise exception 'no_autorizado';
  end if;

  -- Primero se bloquea la caja abierta (si existe), después el pago.
  -- Así se evita confirmar un cobro mientras la caja se está cerrando.
  select id into cs from cash_sessions
  where local_id = p.local_id and status = 'open'
  order by opened_at desc
  limit 1
  for update;

  select * into p from payments where id = p_payment for update;
  if p.status <> 'pending' then raise exception 'pago_no_pendiente'; end if;

  -- Si el local ya usa caja, el efectivo solo se confirma con una caja abierta.
  -- Los locales que nunca abrieron una caja mantienen el comportamiento anterior.
  if p.method = 'cash' and cs is null
     and exists (select 1 from cash_sessions where local_id = p.local_id) then
    raise exception 'caja_cerrada';
  end if;

  update payments
  set status = 'paid',
      provider_ref = coalesce(p_ref, provider_ref),
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      cash_session_id = cs
  where id = p.id;
end $$;

-- ============================================================
-- 9b. Pedidos y solicitudes de pago respetan la caja
-- ============================================================
create or replace function request_payment(p_token uuid, p_method text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s table_sessions; due bigint; pid uuid; prev_method text; prev_amount bigint;
  uses_cash boolean; cash_open uuid; v_sid uuid;
begin
  if p_method not in ('qr', 'card', 'cash', 'mp') then raise exception 'metodo_invalido'; end if;

  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;
  v_sid := s.id;

  select exists(select 1 from cash_sessions where local_id = s.local_id) into uses_cash;
  if uses_cash then
    select id into cash_open from cash_sessions
    where local_id = s.local_id and status = 'open'
    order by opened_at desc limit 1
    for share;
    if cash_open is null then
      if p_method = 'cash' then raise exception 'caja_cerrada'; end if;
      raise exception 'mesa_cerrada';
    end if;
    select * into s from table_sessions where id = v_sid and status = 'open';
    if s.id is null then raise exception 'mesa_cerrada'; end if;
  end if;

  if p_method = 'mp' and not exists (
    select 1 from locals where id = s.local_id and online_payments
  ) then
    raise exception 'pagos_online_deshabilitados';
  end if;

  due := coalesce((select sum(total_cents) from orders where session_id = s.id and status <> 'cancelled'), 0)
       - coalesce((select sum(amount_cents) from payments where session_id = s.id and status = 'paid'), 0);
  if due <= 0 then raise exception 'nada_para_pagar'; end if;

  -- Doble toque o reintento: si el pendiente sigue siendo válido, se reutiliza.
  select id, method, amount_cents into pid, prev_method, prev_amount
  from payments where session_id = s.id and status = 'pending'
  order by created_at desc limit 1;

  if pid is not null and prev_method = p_method and prev_amount = due then
    update payments set status = 'failed'
    where session_id = s.id and status = 'pending' and id <> pid;
    return pid;
  end if;

  -- Cambió el medio o el importe: se anula el pendiente anterior.
  update payments set status = 'failed'
  where session_id = s.id and status = 'pending';

  insert into payments(local_id, session_id, method, amount_cents, provider)
  values (
    s.local_id,
    s.id,
    p_method,
    due,
    case when p_method = 'mp' then 'mercadopago' else 'manual' end
  )
  returning id into pid;

  return pid;
end $$;

create or replace function create_order(p_token uuid, p_client_key text, p_items jsonb, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s table_sessions; o uuid; total int := 0; r record; m menu_items; ck text;
  req_ids text[]; removed_json jsonb; matched int; mode text;
  uses_cash boolean; cash_open uuid; v_sid uuid;
begin
  if p_client_key is null or length(trim(p_client_key)) = 0 then raise exception 'pedido_invalido'; end if;
  ck := left(p_client_key, 64);

  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;
  v_sid := s.id;

  -- Si el local usa caja, el pedido solo entra con la caja abierta y sin
  -- cruzarse con un cierre en curso.
  select exists(select 1 from cash_sessions where local_id = s.local_id) into uses_cash;
  if uses_cash then
    select id into cash_open from cash_sessions
    where local_id = s.local_id and status = 'open'
    order by opened_at desc limit 1
    for share;
    if cash_open is null then raise exception 'caja_cerrada'; end if;
    select * into s from table_sessions where id = v_sid and status = 'open';
    if s.id is null then raise exception 'mesa_cerrada'; end if;
  end if;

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
-- 10. Realtime y permisos
-- ============================================================
do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cash_sessions'
  ) then
    alter publication supabase_realtime add table cash_sessions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cash_movements'
  ) then
    alter publication supabase_realtime add table cash_movements;
  end if;
end $$;

revoke execute on function open_cash_session(uuid, int, text),
  close_cash_session(uuid, int, text),
  add_cash_movement(uuid, text, int, text),
  void_cash_movement(uuid),
  cash_overview(uuid),
  cash_sessions_history(uuid, int),
  cash_session_detail(uuid),
  sales_report(uuid, date, date)
from public, anon;

grant execute on function open_cash_session(uuid, int, text),
  close_cash_session(uuid, int, text),
  add_cash_movement(uuid, text, int, text),
  void_cash_movement(uuid),
  cash_overview(uuid),
  cash_sessions_history(uuid, int),
  cash_session_detail(uuid),
  sales_report(uuid, date, date)
to authenticated;

-- Reafirma permisos de las funciones recreadas.
revoke execute on function join_table(text, int) from public;
grant execute on function join_table(text, int) to anon, authenticated;
revoke execute on function open_table(uuid) from public, anon;
grant execute on function open_table(uuid) to authenticated;
revoke execute on function confirm_payment(uuid, text) from public, anon;
grant execute on function confirm_payment(uuid, text) to authenticated, service_role;
grant execute on function request_payment(uuid, text) to anon, authenticated, service_role;
grant execute on function create_order(uuid, text, jsonb, text) to anon, authenticated, service_role;

-- Refresca la caché de PostgREST para que las RPC y columnas nuevas queden disponibles.
notify pgrst, 'reload schema';
