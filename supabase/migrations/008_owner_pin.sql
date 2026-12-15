-- Restaurante QR · 008
-- PIN del dueño: se pide al abrir la pestaña "Dueño" del panel.
-- Se guarda con hash bcrypt (pgcrypto) y con bloqueo temporal tras 5 intentos fallidos.
-- Ejecutar DESPUÉS de 007_kitchen_flow.sql.

create table if not exists owner_pins(
  user_id uuid primary key references auth.users on delete cascade,
  pin_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table owner_pins enable row level security;
revoke all on owner_pins from public, anon, authenticated;

-- ============================================================
-- Uso interno: verifica un PIN aplicando bloqueo por intentos.
-- Devuelve {ok:true} o {ok:false, error, attempts_left | retry_after}.
-- ============================================================
create or replace function _owner_pin_try(p_uid uuid, p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r owner_pins;
  secs int;
  nxt int;
begin
  select * into r from owner_pins where user_id = p_uid for update;
  if r.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'pin_no_configurado');
  end if;

  if r.locked_until is not null and r.locked_until > now() then
    secs := greatest(1, ceil(extract(epoch from (r.locked_until - now())))::int);
    return jsonb_build_object('ok', false, 'error', 'pin_bloqueado', 'retry_after', secs);
  end if;

  if r.pin_hash = crypt(coalesce(p_pin, ''), r.pin_hash) then
    update owner_pins
    set failed_attempts = 0, locked_until = null
    where user_id = p_uid;
    return jsonb_build_object('ok', true);
  end if;

  nxt := r.failed_attempts + 1;
  if nxt >= 5 then
    update owner_pins
    set failed_attempts = 0, locked_until = now() + interval '60 seconds'
    where user_id = p_uid;
    return jsonb_build_object('ok', false, 'error', 'pin_bloqueado', 'retry_after', 60);
  end if;

  update owner_pins
  set failed_attempts = nxt, locked_until = null
  where user_id = p_uid;
  return jsonb_build_object('ok', false, 'error', 'pin_incorrecto', 'attempts_left', 5 - nxt);
end $$;

revoke execute on function _owner_pin_try(uuid, text) from public, anon, authenticated;

-- ============================================================
-- Estado actual del PIN para el usuario autenticado.
-- ============================================================
create or replace function owner_pin_state()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r owner_pins;
  secs int := 0;
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  select * into r from owner_pins where user_id = auth.uid();
  if r.user_id is not null and r.locked_until is not null and r.locked_until > now() then
    secs := greatest(1, ceil(extract(epoch from (r.locked_until - now())))::int);
  end if;
  return jsonb_build_object('has_pin', r.user_id is not null, 'retry_after', secs);
end $$;

-- ============================================================
-- Crear PIN por primera vez (solo dueños).
-- ============================================================
create or replace function create_owner_pin(p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  u uuid := auth.uid();
  v_pin text := btrim(coalesce(p_pin, ''));
begin
  if u is null then raise exception 'no_autenticado'; end if;
  if not exists (select 1 from staff where user_id = u and role = 'owner') then
    raise exception 'no_autorizado';
  end if;
  if v_pin !~ '^[0-9]{4,6}$' then raise exception 'pin_invalido'; end if;
  if exists (select 1 from owner_pins where user_id = u) then
    raise exception 'pin_existente';
  end if;
  insert into owner_pins(user_id, pin_hash)
  values (u, crypt(v_pin, gen_salt('bf', 10)));
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================
-- Verificar PIN para desbloquear la pestaña Dueño.
-- ============================================================
create or replace function verify_owner_pin(p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  return _owner_pin_try(auth.uid(), btrim(coalesce(p_pin, '')));
end $$;

-- ============================================================
-- Cambiar PIN desde el panel (requiere el PIN actual).
-- ============================================================
create or replace function change_owner_pin(p_current text, p_new text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  u uuid := auth.uid();
  res jsonb;
  v_new text := btrim(coalesce(p_new, ''));
begin
  if u is null then raise exception 'no_autenticado'; end if;
  if not exists (select 1 from staff where user_id = u and role = 'owner') then
    raise exception 'no_autorizado';
  end if;
  res := _owner_pin_try(u, btrim(coalesce(p_current, '')));
  if not coalesce((res->>'ok')::boolean, false) then return res; end if;
  if v_new !~ '^[0-9]{4,6}$' then raise exception 'pin_invalido'; end if;

  update owner_pins
  set pin_hash = crypt(v_new, gen_salt('bf', 10)),
      failed_attempts = 0,
      locked_until = null,
      updated_at = now()
  where user_id = u;
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================
-- Restablecer PIN olvidado: exige la contraseña de la cuenta y
-- la verifica en el servidor contra auth.users (bcrypt).
-- ============================================================
drop function if exists reset_owner_pin(text);

create or replace function reset_owner_pin(p_password text, p_new text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  u uuid := auth.uid();
  v_new text := btrim(coalesce(p_new, ''));
  v_hash text;
begin
  if u is null then raise exception 'no_autenticado'; end if;
  if not exists (select 1 from staff where user_id = u and role = 'owner') then
    raise exception 'no_autorizado';
  end if;
  if v_new !~ '^[0-9]{4,6}$' then raise exception 'pin_invalido'; end if;

  select encrypted_password into v_hash from auth.users where id = u;
  if v_hash is null or crypt(coalesce(p_password, ''), v_hash) <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'contrasena_incorrecta');
  end if;

  insert into owner_pins(user_id, pin_hash, failed_attempts, locked_until, updated_at)
  values (u, crypt(v_new, gen_salt('bf', 10)), 0, null, now())
  on conflict (user_id) do update
  set pin_hash = excluded.pin_hash,
      failed_attempts = 0,
      locked_until = null,
      updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================
-- Permisos
-- ============================================================
revoke execute on function owner_pin_state(), create_owner_pin(text),
  verify_owner_pin(text), change_owner_pin(text, text), reset_owner_pin(text, text)
  from public, anon, authenticated;
grant execute on function owner_pin_state(), create_owner_pin(text),
  verify_owner_pin(text), change_owner_pin(text, text), reset_owner_pin(text, text)
  to authenticated;
