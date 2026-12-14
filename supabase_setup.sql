-- SMARTATTEND DATABASE SETUP — APPROVED REGISTER + INDIVIDUAL SESSION PINs
-- Run this entire script in Supabase Dashboard > SQL Editor.
-- Then create an administrator account in Authentication > Users and promote it
-- using the ADMIN PROMOTION statement at the bottom.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'student' check (role in ('admin','student')),
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  index_number text not null unique,
  created_at timestamptz not null default now()
);

-- PRELOADED APPROVED STUDENT REGISTER (25 students supplied for this project)
insert into public.students (index_number, full_name) values
  ('5263600001', 'Adowaa Sarkodie Vincential'),
  ('5263600002', 'Amankwaa Alice'),
  ('5263600003', 'Ameah Lawrencia Antwiwaa'),
  ('5263600004', 'Kyei Philip'),
  ('5263600005', 'Oduro Anastasia'),
  ('5263600006', 'Opoku Suzzy'),
  ('5263600007', 'Darko Rebecca Kwakyewaa'),
  ('5263600008', 'Eshun Gloria'),
  ('5263600009', 'Opoku Kelvin Acheampong'),
  ('5263600010', 'Joyce Nyarko'),
  ('5263600011', 'Harriet Aboagyewaa'),
  ('5263600012', 'Adusei Evelyn'),
  ('5263600013', 'Danso Vanessa Yeboah'),
  ('5263600014', 'Boateng Francis'),
  ('5263600015', 'Agyemang Love'),
  ('5263600016', 'Robert Alale'),
  ('5263600017', 'Harun Khairiya'),
  ('5263600018', 'Boatemaa Sandra'),
  ('5263600019', 'Osei Bonsu Vivian'),
  ('5263600020', 'Sarfo Agyemang Emmanuel'),
  ('5263600021', 'Annim Beatrice'),
  ('5263600022', 'Adjei Tweneboah Yaw'),
  ('5263600023', 'Mina Agyiewaa Asamoah'),
  ('5263600024', 'Alhassan Napari'),
  ('5263600025', 'Janet Appiah')
on conflict (index_number) do update set full_name = excluded.full_name;

create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  class_name text not null,
  lecturer_name text not null,
  topic text,
  session_date date not null,
  token uuid not null unique,
  expires_at timestamptz not null,
  is_open boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(session_id, student_id)
);

-- PINs are unique per student per session. Only a one-way bcrypt hash is stored.
create table if not exists public.session_student_pins (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  pin_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique(session_id, student_id)
);

alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_records enable row level security;
alter table public.session_student_pins enable row level security;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, role) values (new.id, 'student')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Profile and admin management policies.
drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles
for select to authenticated using (id = auth.uid());

drop policy if exists "Admins manage students" on public.students;
create policy "Admins manage students" on public.students
for all to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins manage sessions" on public.attendance_sessions;
create policy "Admins manage sessions" on public.attendance_sessions
for all to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins read attendance" on public.attendance_records;
create policy "Admins read attendance" on public.attendance_records
for select to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- No direct client access to PIN hashes. Admins receive readable PINs only
-- from the one-time generation RPC below; students can only submit a PIN.
revoke all on public.session_student_pins from anon, authenticated;

create or replace function public.get_public_attendance_session(p_session_id uuid, p_token uuid)
returns table(class_name text, lecturer_name text, topic text, expires_at timestamptz)
language sql security definer set search_path = public
as $$
  select s.class_name, s.lecturer_name, s.topic, s.expires_at
  from public.attendance_sessions s
  where s.id = p_session_id and s.token = p_token
    and s.is_open = true and s.expires_at > now()
  limit 1;
$$;

-- Admin-only PIN generation. Re-running it invalidates the previous PIN set.
create or replace function public.generate_student_pins(p_session_id uuid)
returns table(full_name text, index_number text, pin_code text)
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_student record;
  v_session public.attendance_sessions%rowtype;
  v_bytes bytea;
  v_number bigint;
  v_pin text;
  v_used_pins text[] := array[]::text[];
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'Only an administrator can generate student PINs.';
  end if;

  select * into v_session from public.attendance_sessions
  where id = p_session_id and is_open = true and expires_at > now()
  for update;
  if not found then raise exception 'This session is closed, expired or unavailable.'; end if;

  delete from public.session_student_pins where session_id = p_session_id;

  for v_student in select st.id, st.full_name, st.index_number
                   from public.students st order by st.index_number
  loop
    loop
      v_bytes := gen_random_bytes(4);
      v_number := (get_byte(v_bytes,0)::bigint * 16777216)
                + (get_byte(v_bytes,1)::bigint * 65536)
                + (get_byte(v_bytes,2)::bigint * 256)
                + get_byte(v_bytes,3)::bigint;
      v_pin := lpad((v_number % 1000000)::text, 6, '0');
      exit when not (v_pin = any(v_used_pins));
    end loop;
    v_used_pins := array_append(v_used_pins, v_pin);

    insert into public.session_student_pins(session_id, student_id, pin_hash)
    values (p_session_id, v_student.id, crypt(v_pin, gen_salt('bf')));

    full_name := v_student.full_name;
    index_number := v_student.index_number;
    pin_code := v_pin;
    return next;
  end loop;
end;
$$;

-- Remove the old no-PIN RPC so it cannot be used to bypass PIN verification.
drop function if exists public.submit_attendance(uuid, uuid, text, text);

create or replace function public.submit_attendance(
  p_session_id uuid,
  p_token uuid,
  p_student_name text,
  p_index_number text,
  p_pin_code text
)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_session public.attendance_sessions%rowtype;
  v_student public.students%rowtype;
  v_pin public.session_student_pins%rowtype;
  v_name text := trim(coalesce(p_student_name, ''));
  v_index text := upper(trim(coalesce(p_index_number, '')));
  v_pin_code text := trim(coalesce(p_pin_code, ''));
  v_inserted integer;
begin
  if length(v_name) < 2 or length(v_name) > 100 then raise exception 'Enter a valid full name.'; end if;
  if length(v_index) < 3 or length(v_index) > 40 or v_index !~ '^[A-Z0-9/-]+$' then
    raise exception 'Enter a valid index number.';
  end if;
  if v_pin_code !~ '^[0-9]{6}$' then raise exception 'Enter the six-digit PIN given to you by the lecturer.'; end if;

  select * into v_session from public.attendance_sessions
  where id = p_session_id and token = p_token and is_open = true and expires_at > now();
  if not found then raise exception 'This attendance session is closed, expired or invalid.'; end if;

  select * into v_student from public.students where index_number = v_index;
  if not found then raise exception 'This index number is not on the approved student register. Contact the lecturer.'; end if;
  if lower(trim(v_student.full_name)) <> lower(v_name) then
    raise exception 'The name does not match the approved student register. Check your details.';
  end if;

  select * into v_pin from public.session_student_pins
  where session_id = p_session_id and student_id = v_student.id
  for update;
  if not found then raise exception 'Your personal PIN has not been generated for this session. Ask the lecturer.'; end if;

  if v_pin.used_at is not null then
    if exists(select 1 from public.attendance_records ar where ar.session_id = p_session_id and ar.student_id = v_student.id) then
      return jsonb_build_object('status', 'already_recorded');
    end if;
    raise exception 'This PIN has already been used. Ask the lecturer for assistance.';
  end if;

  if crypt(v_pin_code, v_pin.pin_hash) <> v_pin.pin_hash then
    raise exception 'Incorrect personal PIN. Use the PIN given to you by the lecturer.';
  end if;

  insert into public.attendance_records(session_id, student_id)
  values (p_session_id, v_student.id)
  on conflict (session_id, student_id) do nothing;
  get diagnostics v_inserted = row_count;

  update public.session_student_pins set used_at = now()
  where id = v_pin.id;

  if v_inserted = 0 then return jsonb_build_object('status', 'already_recorded'); end if;
  return jsonb_build_object('status', 'recorded');
end;
$$;

grant execute on function public.get_public_attendance_session(uuid, uuid) to anon, authenticated;
grant execute on function public.submit_attendance(uuid, uuid, text, text, text) to anon, authenticated;
grant execute on function public.generate_student_pins(uuid) to authenticated;

-- IMPORTANT: After creating your administrator user in Supabase Auth,
-- copy that user's UUID and run this command separately:
-- insert into public.profiles (id, role)
-- values ('PASTE-ADMIN-USER-UUID-HERE', 'admin')
-- on conflict (id) do update set role = 'admin';
