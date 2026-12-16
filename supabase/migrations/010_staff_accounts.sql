-- Restaurante QR - 010
-- Cuentas de empleados creadas por el duenio (nombre + usuario + contrasenia),
-- sin necesitar email propio. Se apoyan en Supabase Auth: cada usuario interno
-- se guarda en auth.users con un email tecnico @staff.irnnova.store y hash bcrypt.
-- Solo un duenio del local puede crear cuentas, cambiar contrasenias o quitarlas.
-- Ejecutar DESPUES de 009_caja_reportes.sql.

create table if not exists staff_accounts(
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_accounts_username_fmt check (username ~ '^[a-z0-9][a-z0-9._-]{2,23}$')
);

alter table staff_accounts enable row level security;
revoke all on staff_accounts from public, anon, authenticated;

-- ============================================================
-- Crear cuenta de empleado (solo duenio del local).
-- Si el usuario habia sido dado de baja y ya no pertenece a ningun local,
-- se reutiliza la misma cuenta interna (conserva historial contable).
-- ============================================================
create or replace function create_staff_account(
  p_local uuid,
  p_name text,
  p_username text,
  p_password text,
  p_role text
)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_uname text := regexp_replace(lower(btrim(coalesce(p_username, ''))), '^@+', '');
  v_email text;
  v_uid uuid;
  v_existing uuid;
  v_pass text := coalesce(p_password, '');
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  if p_role is null or p_role not in ('owner', 'cashier', 'kitchen', 'chef', 'waiter') then
    raise exception 'rol_invalido';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'nombre_invalido';
  end if;
  if v_uname !~ '^[a-z0-9][a-z0-9._-]{2,23}$' then
    raise exception 'usuario_invalido';
  end if;
  if char_length(v_pass) < 6 then
    raise exception 'clave_corta';
  end if;
  if octet_length(v_pass) > 72 then
    raise exception 'clave_larga';
  end if;

  select user_id into v_existing from staff_accounts where username = v_uname for update;

  if v_existing is not null then
    -- La cuenta existe: solo se puede reutilizar si fue dada de baja de todos los locales.
    if exists (select 1 from staff where user_id = v_existing) then
      raise exception 'usuario_en_uso';
    end if;
    v_uid := v_existing;
    select email into v_email from auth.users where id = v_uid;

    update auth.users
    set encrypted_password = crypt(v_pass, gen_salt('bf', 10)),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        banned_until = null,
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
          || jsonb_build_object('name', v_name, 'email_verified', true),
        updated_at = now()
    where id = v_uid;

    update staff_accounts
    set display_name = v_name, updated_at = now()
    where user_id = v_uid;

    delete from owner_pins where user_id = v_uid;
  else
    v_email := v_uname || '@staff.irnnova.store';
    if exists (select 1 from auth.users where lower(email) = v_email) then
      raise exception 'usuario_en_uso';
    end if;

    v_uid := gen_random_uuid();

    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous,
      created_at, updated_at
    ) values (
      v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      v_email, crypt(v_pass, gen_salt('bf', 10)), now(),
      '', '', '', '',
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      jsonb_build_object(
        'sub', v_uid::text, 'email', v_email, 'email_verified', true,
        'phone_verified', false, 'name', v_name
      ),
      false, false, now(), now()
    );

    insert into auth.identities (
      id, user_id, provider_id, provider, identity_data,
      last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_uid, v_uid::text, 'email',
      jsonb_build_object(
        'sub', v_uid::text, 'email', v_email, 'email_verified', true,
        'phone_verified', false
      ),
      now(), now(), now()
    );

    insert into staff_accounts(user_id, username, display_name, created_by)
    values (v_uid, v_uname, v_name, auth.uid());
  end if;

  insert into staff(user_id, local_id, role)
  values (v_uid, p_local, p_role)
  on conflict (user_id, local_id) do update set role = excluded.role;

  return jsonb_build_object('user_id', v_uid, 'username', v_uname, 'name', v_name, 'role', p_role);
exception
  when unique_violation then
    raise exception 'usuario_en_uso';
end $$;

-- ============================================================
-- Cambiar la contrasenia de una cuenta creada por el local.
-- Cierra las sesiones abiertas de esa persona.
-- ============================================================
create or replace function set_staff_password(p_local uuid, p_user uuid, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_pass text := coalesce(p_password, '');
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  if not exists (select 1 from staff where user_id = p_user and local_id = p_local) then
    raise exception 'staff_inexistente';
  end if;
  if not exists (select 1 from staff_accounts where user_id = p_user) then
    raise exception 'cuenta_no_administrada';
  end if;
  if char_length(v_pass) < 6 then raise exception 'clave_corta'; end if;
  if octet_length(v_pass) > 72 then raise exception 'clave_larga'; end if;

  update auth.users
  set encrypted_password = crypt(v_pass, gen_salt('bf', 10)),
      banned_until = null,
      updated_at = now()
  where id = p_user;

  delete from auth.sessions where user_id = p_user;
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================
-- Listado de personal con usuario/nombre para cuentas creadas por el local.
-- ============================================================
drop function if exists public.list_staff(uuid);

create or replace function list_staff(p_local uuid)
returns table(user_id uuid, email text, role text, username text, name text, managed boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff(p_local, array['owner']) then raise exception 'no_autorizado'; end if;
  return query
    select s.user_id,
           case when sa.user_id is not null then null::text else u.email::text end as email,
           s.role,
           sa.username,
           coalesce(nullif(sa.display_name, ''), u.raw_user_meta_data ->> 'name', '')::text as name,
           (sa.user_id is not null) as managed
    from staff s
    join auth.users u on u.id = s.user_id
    left join staff_accounts sa on sa.user_id = s.user_id
    where s.local_id = p_local
    order by
      case s.role when 'owner' then 0 when 'cashier' then 1 when 'chef' then 2 when 'kitchen' then 3 else 4 end,
      coalesce(nullif(sa.display_name, ''), u.email);
end $$;

-- ============================================================
-- Quitar del personal: si es una cuenta creada por el local y ya no
-- pertenece a ningun local, se deshabilita y se cierran sus sesiones.
-- No se borra el usuario para conservar el historial de caja y pedidos.
-- ============================================================
create or replace function remove_staff(p_local uuid, p_user uuid)
returns void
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

  if exists (select 1 from staff_accounts where user_id = p_user)
     and not exists (select 1 from staff where user_id = p_user) then
    delete from auth.sessions where user_id = p_user;
    delete from owner_pins where user_id = p_user;
    update auth.users
    set encrypted_password = '!disabled.' || gen_random_uuid()::text,
        banned_until = now() + interval '100 years',
        updated_at = now()
    where id = p_user;
  end if;
end $$;

-- ============================================================
-- Permisos
-- ============================================================
revoke all on function create_staff_account(uuid, text, text, text, text) from public, anon;
revoke all on function set_staff_password(uuid, uuid, text) from public, anon;
revoke all on function list_staff(uuid) from public, anon;
grant execute on function create_staff_account(uuid, text, text, text, text) to authenticated;
grant execute on function set_staff_password(uuid, uuid, text) to authenticated;
grant execute on function list_staff(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
