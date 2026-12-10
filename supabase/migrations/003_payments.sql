-- Restaurante QR · 003
-- Cobros online con Mercado Pago (Checkout Pro) y pago manual.
-- Ejecutar DESPUÉS de 002_product_ready.sql.

-- ============================================================
-- 1. Configuración de cobros por local
-- ============================================================
alter table locals
  add column if not exists online_payments boolean not null default false,
  add column if not exists currency text not null default 'ARS';

alter table locals drop constraint if exists locals_currency_check;
alter table locals add constraint locals_currency_check
  check (currency ~ '^[A-Z]{3}$');

alter table payments
  add column if not exists provider text not null default 'manual',
  add column if not exists external_id text,
  add column if not exists checkout_url text;

-- El método "mp" es el checkout online; qr/card/cash siguen siendo manuales.
alter table payments drop constraint if exists payments_method_check;
alter table payments add constraint payments_method_check
  check (method in ('qr', 'card', 'cash', 'mp'));

alter table payments drop constraint if exists payments_provider_check;
alter table payments add constraint payments_provider_check
  check (provider in ('manual', 'mercadopago'));

create unique index if not exists payments_external_id_idx
  on payments(external_id) where external_id is not null;

-- ============================================================
-- 2. Si cambia la cuenta, los cobros pendientes dejan de ser válidos
-- ============================================================
create or replace function invalidate_pending_on_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT')
     or (tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled') then
    update payments set status = 'failed'
    where session_id = new.session_id and status = 'pending';
  end if;
  return new;
end $$;

drop trigger if exists orders_invalidate_pending on orders;
create trigger orders_invalidate_pending
after insert or update of status on orders
for each row execute function invalidate_pending_on_order();

-- ============================================================
-- 3. get_session devuelve si el local cobra online y el link de pago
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
-- 4. request_payment acepta "mp" solo si el local lo habilitó
-- ============================================================
create or replace function request_payment(p_token uuid, p_method text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s table_sessions; due bigint; pid uuid; prev_method text; prev_amount bigint;
begin
  if p_method not in ('qr', 'card', 'cash', 'mp') then raise exception 'metodo_invalido'; end if;

  select * into s from table_sessions where token = p_token and status = 'open';
  if s.id is null then raise exception 'mesa_cerrada'; end if;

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

-- ============================================================
-- 5. Funciones exclusivas de las Edge Functions (service_role)
-- ============================================================
-- Guarda el link de Checkout Pro en el pago pendiente y devuelve el link vigente.
drop function if exists attach_checkout(uuid, text, text);
create function attach_checkout(
  p_payment uuid,
  p_checkout_url text,
  p_external_id text
) returns text
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'no_autorizado'; end if;
  if p_checkout_url is null or p_checkout_url !~ '^https://' then raise exception 'url_invalida'; end if;

  select * into p from payments where id = p_payment for update;
  if p.id is null then raise exception 'pago_inexistente'; end if;
  if p.method <> 'mp' or p.provider <> 'mercadopago' then raise exception 'pago_no_online'; end if;
  if p.status = 'paid' then raise exception 'pago_ya_confirmado'; end if;
  if p.status <> 'pending' then raise exception 'pago_no_pendiente'; end if;
  if p.checkout_url is not null then return p.checkout_url; end if;

  update payments
  set checkout_url = p_checkout_url,
      external_id = nullif(left(coalesce(p_external_id, ''), 120), '')
  where id = p.id;

  return p_checkout_url;
end $$;

-- Confirmación idempotente desde el webhook. No baja pagos ya cobrados.
create or replace function reconcile_mp_payment(
  p_payment uuid,
  p_status text,
  p_ref text default null
) returns text
language plpgsql security definer set search_path = public as $$
declare p payments; ref text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'no_autorizado'; end if;
  if p_status not in ('paid', 'failed', 'refunded') then raise exception 'estado_invalido'; end if;

  select * into p from payments where id = p_payment for update;
  if p.id is null then raise exception 'pago_inexistente'; end if;
  if p.provider <> 'mercadopago' then raise exception 'pago_no_online'; end if;

  ref := nullif(left(coalesce(p_ref, ''), 200), '');

  if p_status = 'paid' then
    if p.status = 'paid' then
      if p.provider_ref is null and ref is not null then
        update payments set provider_ref = ref where id = p.id;
      end if;
      return 'already_paid';
    end if;
    if p.status = 'refunded' then return 'refunded'; end if;

    update payments
    set status = 'paid',
        provider_ref = coalesce(ref, provider_ref),
        confirmed_at = now()
    where id = p.id;
    return 'paid';
  end if;

  if p_status = 'failed' then
    if p.status = 'pending' then
      update payments set status = 'failed' where id = p.id;
      return 'failed';
    end if;
    return p.status;
  end if;

  -- refunded / charged_back
  if p.status in ('paid', 'pending') then
    update payments set status = 'refunded', provider_ref = coalesce(ref, provider_ref)
    where id = p.id;
    return 'refunded';
  end if;
  return p.status;
end $$;

-- Caja puede anular un cobro pendiente (por ejemplo, si el cliente cambió de medio).
create or replace function void_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = p_payment for update;
  if p.id is null then raise exception 'pago_inexistente'; end if;
  if not is_staff(p.local_id, array['owner', 'cashier']) then raise exception 'no_autorizado'; end if;
  if p.status <> 'pending' then raise exception 'pago_no_pendiente'; end if;
  update payments set status = 'failed' where id = p.id;
end $$;

-- ============================================================
-- 6. Permisos
-- ============================================================
revoke execute on function get_session(uuid), request_payment(uuid, text) from public;
grant execute on function get_session(uuid), request_payment(uuid, text) to anon, authenticated;

revoke execute on function attach_checkout(uuid, text, text),
  reconcile_mp_payment(uuid, text, text),
  void_payment(uuid),
  invalidate_pending_on_order()
from public, anon, authenticated;

grant execute on function void_payment(uuid) to authenticated;
grant execute on function attach_checkout(uuid, text, text),
  reconcile_mp_payment(uuid, text, text)
to service_role;
