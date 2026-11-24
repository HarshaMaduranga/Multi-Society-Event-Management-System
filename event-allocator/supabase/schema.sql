-- =====================================================================
-- ClubSync database (Supabase / PostgreSQL)
--
-- HOW TO USE
--   Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
--   It is safe to run again later (tables are kept, functions are replaced).
--
-- HOW IT IS PROTECTED
--   * Passwords are never stored as text. They are hashed with bcrypt (pgcrypto).
--   * Row Level Security is ON for every table and there are NO policies, so the
--     public "anon" key can not read or write the tables directly.
--   * The website only talks to the database through the functions below.
--     Each function checks who is calling (a login "session" token) and what
--     that person is allowed to do.
--   * Task descriptions are only returned to the people who may see them:
--     the assignee, the crew head of that crew, and the Event Head of the event.
--   * Societies (clubs) are managed by the SITE ADMIN, who logs in on the website.
--     The admin password is NOT set from the website: you set it yourself in the
--     SQL Editor with supabase/set_admin_password.sql, so nobody can claim it first.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- TABLES
-- ---------------------------------------------------------------------

-- One row per club that has set an ExCo password (club keys come from the website: ICTS, IEEE ...)
create table if not exists public.club_settings (
    club            text primary key,
    exco_hash       text,
    failed_attempts int  not null default 0,
    locked_until    timestamptz
);

create table if not exists public.events (
    id                uuid primary key default gen_random_uuid(),
    club              text not null,
    name              text not null,
    head_username     text not null,
    head_hash         text not null,
    head_failed       int  not null default 0,
    head_locked_until timestamptz,
    created_at        timestamptz not null default now()
);
create unique index if not exists events_club_name_uq on public.events (club, lower(name));

create table if not exists public.crews (
    id          uuid primary key default gen_random_uuid(),
    event_id    uuid not null references public.events(id) on delete cascade,
    name        text not null,
    sort_order  int  not null default 0,
    head_name   text not null,
    head_hash   text,                         -- null = crew head not set up yet
    head_failed int  not null default 0,
    head_locked boolean not null default false,
    unique (event_id, name)
);

create table if not exists public.members (
    id              uuid primary key default gen_random_uuid(),
    crew_id         uuid not null references public.crews(id) on delete cascade,
    name            text not null,
    pass_hash       text not null,
    failed_attempts int  not null default 0,
    locked          boolean not null default false,
    created_at      timestamptz not null default now()
);
create unique index if not exists members_crew_name_uq on public.members (crew_id, lower(name));

create table if not exists public.tasks (
    id         uuid primary key default gen_random_uuid(),
    crew_id    uuid not null references public.crews(id) on delete cascade,
    member_id  uuid references public.members(id) on delete cascade,   -- null = the crew head's own task
    text       text not null check (length(trim(text)) > 0 and length(text) <= 500),
    deadline   date,
    done       boolean not null default false,
    created_at timestamptz not null default now()
);
create index if not exists tasks_crew_idx   on public.tasks (crew_id);
create index if not exists tasks_member_idx on public.tasks (member_id);

-- Logged-in people. The website keeps the token in memory only.
create table if not exists public.sessions (
    token      uuid primary key default gen_random_uuid(),
    role       text not null check (role in ('admin', 'exco', 'project_head', 'head', 'member')),
    club       text not null,
    event_id   uuid,
    crew_id    uuid,
    member_id  uuid,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '12 hours'
);

-- Upgrading an existing database: let sessions have the 'admin' role
alter table public.sessions drop constraint if exists sessions_role_check;
alter table public.sessions add constraint sessions_role_check
    check (role in ('admin', 'exco', 'project_head', 'head', 'member'));

-- The societies / clubs shown on the website (managed by the site admin).
-- "key" is the short code stored on events (ICTS, IEEE ...) and can not change later.
-- image_url is either a path of a file in the website's public folder (the first six)
-- or a small image stored directly as a data: URL (logos uploaded by the admin).
create table if not exists public.societies (
    key        text primary key check (key ~ '^[A-Za-z0-9]{2,20}$'),
    name       text not null check (length(trim(name)) between 2 and 60),
    image_url  text check (image_url is null or length(image_url) <= 200000),
    sort_order int  not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create unique index if not exists societies_key_lower_uq  on public.societies (lower(key));
create unique index if not exists societies_name_lower_uq on public.societies (lower(name));

insert into public.societies (key, name, image_url, sort_order) values
    ('ICTS',      'ICTS Society',        'icts.jpeg',      1),
    ('Adventure', 'Adventure Club',      'adventure.jpeg', 2),
    ('IEEE',      'IEEE Student Branch', 'ieee.jpeg',      3),
    ('Gavel',     'Gavel Club',          'gavel.jpeg',     4),
    ('Leo',       'Leo Club',            'leo.jpeg',       5),
    ('CSDS',      'CSDS Society',        'csds.jpeg',      6)
on conflict do nothing;

-- Exactly one row: the site admin password (set it with supabase/set_admin_password.sql)
create table if not exists public.site_admin (
    id              int primary key default 1 check (id = 1),
    admin_hash      text not null,
    failed_attempts int  not null default 0,
    locked_until    timestamptz
);

-- Lock everything down: no direct access from the browser
alter table public.club_settings enable row level security;
alter table public.events        enable row level security;
alter table public.crews         enable row level security;
alter table public.members       enable row level security;
alter table public.tasks         enable row level security;
alter table public.sessions      enable row level security;
alter table public.societies     enable row level security;
alter table public.site_admin    enable row level security;

revoke all on public.club_settings, public.events, public.crews,
              public.members, public.tasks, public.sessions,
              public.societies, public.site_admin from anon, authenticated;

-- ---------------------------------------------------------------------
-- PRIVATE HELPERS (not callable from the website)
-- ---------------------------------------------------------------------

create or replace function private.fail(p_message text)
returns jsonb language sql immutable as $$
    select jsonb_build_object('ok', false, 'error', p_message)
$$;

create or replace function private.cleanup_sessions()
returns void language sql security definer set search_path = public, extensions as $$
    delete from public.sessions where expires_at < now();
$$;

-- Returns the session row, or raises an error if the token is missing / expired / wrong role
create or replace function private.require_session(p_token uuid, p_roles text[])
returns public.sessions language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    select * into s from public.sessions where token = p_token and expires_at > now();
    if not found then
        raise exception 'Your session has expired. Please log in again.';
    end if;
    if p_roles is not null and not (s.role = any (p_roles)) then
        raise exception 'You are not allowed to do that.';
    end if;
    return s;
end $$;

create or replace function private.check_password(p_password text)
returns void language plpgsql immutable as $$
begin
    if p_password is null or length(p_password) < 4 then
        raise exception 'Password must be at least 4 characters.';
    end if;
end $$;

create or replace function private.can_see_task(s public.sessions, t_event uuid, t_crew uuid, t_member uuid)
returns boolean language sql immutable as $$
    select coalesce(
        case s.role
            when 'project_head' then s.event_id = t_event
            when 'head'         then s.crew_id = t_crew
            when 'member'       then t_member is not null and s.member_id = t_member
            else false
        end, false)
$$;

-- ---------------------------------------------------------------------
-- READ: everything the website needs in one call
--   Without a token: public overview (names + progress, task text hidden)
--   With a token   : same, plus the task text this person is allowed to see
-- ---------------------------------------------------------------------

create or replace function public.get_snapshot(p_token uuid default null)
returns jsonb language plpgsql security definer stable set search_path = public, extensions as $$
declare s public.sessions;
begin
    if p_token is not null then
        select * into s from public.sessions where token = p_token and expires_at > now();
    end if;

    return jsonb_build_object(
        'societies', coalesce((
            select jsonb_agg(jsonb_build_object(
                'key', key, 'name', name, 'hasImage', image_url is not null, 'updatedAt', updated_at)
                order by sort_order, created_at, key)
            from public.societies), '[]'::jsonb),
        'settings', coalesce((
            select jsonb_agg(jsonb_build_object('club', club, 'hasExcoPassword', exco_hash is not null))
            from public.club_settings), '[]'::jsonb),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object('id', id, 'club', club, 'name', name) order by created_at, id)
            from public.events), '[]'::jsonb),
        'crews', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', id, 'eventId', event_id, 'name', name, 'headName', head_name,
                'hasPassword', head_hash is not null, 'locked', head_locked) order by event_id, sort_order)
            from public.crews), '[]'::jsonb),
        'members', coalesce((
            select jsonb_agg(jsonb_build_object('id', id, 'crewId', crew_id, 'name', name, 'locked', locked) order by created_at, id)
            from public.members), '[]'::jsonb),
        'tasks', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', t.id, 'crewId', t.crew_id, 'memberId', t.member_id,
                'text', case when private.can_see_task(s, c.event_id, t.crew_id, t.member_id) then t.text else '' end,
                'deadline', t.deadline, 'done', t.done, 'createdAt', t.created_at) order by t.created_at, t.id)
            from public.tasks t join public.crews c on c.id = t.crew_id), '[]'::jsonb),
        'me', case when s.token is not null
                   then jsonb_build_object('role', s.role, 'club', s.club, 'eventId', s.event_id,
                                           'crewId', s.crew_id, 'memberId', s.member_id)
                   else null end
    );
end $$;

-- ---------------------------------------------------------------------
-- LOGIN  (they return {ok:false,error} instead of raising, so that
--         failed-attempt counters are saved)
-- ---------------------------------------------------------------------

create or replace function public.exco_login(p_club text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare st public.club_settings; tok uuid; n int;
begin
    perform private.cleanup_sessions();
    select * into st from public.club_settings where club = p_club;
    if not found or st.exco_hash is null then
        return jsonb_build_object('ok', false, 'code', 'NO_PASSWORD', 'error', 'ExCo access for this society has not been set up yet. Please ask the site admin.');
    end if;
    if st.locked_until is not null and st.locked_until > now() then
        return private.fail('Too many wrong attempts. Please try again in a few minutes.');
    end if;
    if st.exco_hash = crypt(coalesce(p_password, ''), st.exco_hash) then
        update public.club_settings set failed_attempts = 0, locked_until = null where club = p_club;
        insert into public.sessions (role, club) values ('exco', p_club) returning token into tok;
        return jsonb_build_object('ok', true, 'token', tok);
    end if;
    n := st.failed_attempts + 1;
    if n >= 5 then
        update public.club_settings set failed_attempts = 0, locked_until = now() + interval '10 minutes' where club = p_club;
        return private.fail('Too many wrong attempts. ExCo login is locked for 10 minutes.');
    end if;
    update public.club_settings set failed_attempts = n where club = p_club;
    return private.fail('Incorrect ExCo password.');
end $$;

-- First-time setup: only works while the club has no ExCo password yet
-- Disabled on purpose: if anybody could create the ExCo password, the first visitor could take over a
-- society. The site admin now sets ExCo passwords (add_society / set_exco_password).
create or replace function public.exco_setup(p_club text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
    return private.fail('ExCo access is set up by the site admin. Please ask the site admin for the ExCo password.');
end $$;

create or replace function public.event_head_login(p_event_id uuid, p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare ev public.events; tok uuid; n int;
begin
    perform private.cleanup_sessions();
    select * into ev from public.events where id = p_event_id;
    if not found then return private.fail('This event no longer exists.'); end if;
    if ev.head_locked_until is not null and ev.head_locked_until > now() then
        return private.fail('Too many wrong attempts. Please try again in a few minutes.');
    end if;
    if trim(coalesce(p_username, '')) = ev.head_username and ev.head_hash = crypt(coalesce(p_password, ''), ev.head_hash) then
        update public.events set head_failed = 0, head_locked_until = null where id = ev.id;
        insert into public.sessions (role, club, event_id) values ('project_head', ev.club, ev.id) returning token into tok;
        return jsonb_build_object('ok', true, 'token', tok);
    end if;
    n := ev.head_failed + 1;
    if n >= 5 then
        update public.events set head_failed = 0, head_locked_until = now() + interval '10 minutes' where id = ev.id;
        return private.fail('Too many wrong attempts. Event Head login is locked for 10 minutes.');
    end if;
    update public.events set head_failed = n where id = ev.id;
    return private.fail('Invalid username or password.');
end $$;

-- Crew head (p_member_id is null) or crew member
create or replace function public.person_login(p_crew_id uuid, p_member_id uuid, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare c public.crews; ev public.events; m public.members; tok uuid; n int; left_txt text;
begin
    perform private.cleanup_sessions();
    select * into c from public.crews where id = p_crew_id;
    if not found then return private.fail('This crew no longer exists.'); end if;
    select * into ev from public.events where id = c.event_id;

    if p_member_id is null then
        if c.head_hash is null then
            return private.fail('The Event Head has not set a password for this account yet.');
        end if;
        if c.head_locked then
            return private.fail('This account is locked after 3 wrong passwords. Ask the Event Head to unlock it.');
        end if;
        if c.head_hash = crypt(coalesce(p_password, ''), c.head_hash) then
            update public.crews set head_failed = 0 where id = c.id;
            insert into public.sessions (role, club, event_id, crew_id)
            values ('head', ev.club, ev.id, c.id) returning token into tok;
            return jsonb_build_object('ok', true, 'token', tok, 'name', c.head_name);
        end if;
        n := c.head_failed + 1;
        update public.crews set head_failed = n, head_locked = (n >= 3) where id = c.id;
    else
        select * into m from public.members where id = p_member_id and crew_id = c.id;
        if not found then return private.fail('This member no longer exists.'); end if;
        if m.locked then
            return private.fail('This account is locked after 3 wrong passwords. Ask the Event Head to unlock it.');
        end if;
        if m.pass_hash = crypt(coalesce(p_password, ''), m.pass_hash) then
            update public.members set failed_attempts = 0 where id = m.id;
            insert into public.sessions (role, club, event_id, crew_id, member_id)
            values ('member', ev.club, ev.id, c.id, m.id) returning token into tok;
            return jsonb_build_object('ok', true, 'token', tok, 'name', m.name);
        end if;
        n := m.failed_attempts + 1;
        update public.members set failed_attempts = n, locked = (n >= 3) where id = m.id;
    end if;

    if n >= 3 then
        return private.fail('Incorrect password. This account is now locked.');
    end if;
    left_txt := (3 - n)::text || case when 3 - n = 1 then ' attempt' else ' attempts' end;
    return private.fail('Incorrect password. ' || left_txt || ' left.');
end $$;

create or replace function public.logout(p_token uuid)
returns jsonb language sql security definer set search_path = public, extensions as $$
    delete from public.sessions where token = p_token;
    select jsonb_build_object('ok', true);
$$;

-- ---------------------------------------------------------------------
-- ExCo actions
-- ---------------------------------------------------------------------

create or replace function public.create_event(p_token uuid, p_name text, p_head_username text, p_head_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; ev_id uuid; crew_name text; i int := 0; nm text := trim(coalesce(p_name, ''));
begin
    s := private.require_session(p_token, array['exco']);
    if nm = '' then raise exception 'Please enter a project name.'; end if;
    if length(nm) > 80 then raise exception 'The project name is too long (max 80 characters).'; end if;
    if trim(coalesce(p_head_username, '')) = '' then raise exception 'Please enter an Event Head username.'; end if;
    perform private.check_password(p_head_password);
    if exists (select 1 from public.events where club = s.club and lower(name) = lower(nm)) then
        raise exception 'A project named "%" already exists.', nm;
    end if;

    insert into public.events (club, name, head_username, head_hash)
    values (s.club, nm, trim(p_head_username), crypt(p_head_password, gen_salt('bf')))
    returning id into ev_id;

    foreach crew_name in array array['Project', 'Logistic', 'Design', 'Finance', 'Delegate'] loop
        i := i + 1;
        insert into public.crews (event_id, name, sort_order, head_name)
        values (ev_id, crew_name, i, crew_name || ' Head (Not Assigned)');
    end loop;
    return jsonb_build_object('ok', true, 'id', ev_id);
end $$;

create or replace function public.delete_event(p_token uuid, p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    s := private.require_session(p_token, array['exco']);
    delete from public.events where id = p_event_id and club = s.club;
    if not found then raise exception 'That project was not found.'; end if;
    return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Event Head actions (only inside their own event)
-- ---------------------------------------------------------------------

create or replace function public.set_head(p_token uuid, p_crew_id uuid, p_name text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; c public.crews; nm text := trim(coalesce(p_name, ''));
begin
    s := private.require_session(p_token, array['project_head']);
    select * into c from public.crews where id = p_crew_id and event_id = s.event_id;
    if not found then raise exception 'That crew was not found.'; end if;
    if nm = '' then raise exception 'Please enter the crew head name.'; end if;
    perform private.check_password(p_password);
    update public.crews
       set head_name = c.name || ' Head: ' || nm,
           head_hash = crypt(p_password, gen_salt('bf')),
           head_failed = 0, head_locked = false
     where id = c.id;
    return jsonb_build_object('ok', true);
end $$;

create or replace function public.add_member(p_token uuid, p_crew_id uuid, p_name text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; c public.crews; nm text := trim(coalesce(p_name, '')); new_id uuid;
begin
    s := private.require_session(p_token, array['project_head']);
    select * into c from public.crews where id = p_crew_id and event_id = s.event_id;
    if not found then raise exception 'That crew was not found.'; end if;
    if nm = '' then raise exception 'Please enter the member name.'; end if;
    perform private.check_password(p_password);
    begin
        insert into public.members (crew_id, name, pass_hash)
        values (c.id, nm, crypt(p_password, gen_salt('bf'))) returning id into new_id;
    exception when unique_violation then
        raise exception '"%" is already in this crew.', nm;
    end;
    return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- p_member_id null = the crew head. Also unlocks the account.
create or replace function public.reset_password(p_token uuid, p_crew_id uuid, p_member_id uuid, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; c public.crews;
begin
    s := private.require_session(p_token, array['project_head']);
    select * into c from public.crews where id = p_crew_id and event_id = s.event_id;
    if not found then raise exception 'That crew was not found.'; end if;
    perform private.check_password(p_password);
    if p_member_id is null then
        update public.crews set head_hash = crypt(p_password, gen_salt('bf')), head_failed = 0, head_locked = false where id = c.id;
    else
        update public.members set pass_hash = crypt(p_password, gen_salt('bf')), failed_attempts = 0, locked = false
         where id = p_member_id and crew_id = c.id;
        if not found then raise exception 'That member was not found.'; end if;
    end if;
    return jsonb_build_object('ok', true);
end $$;

create or replace function public.unlock_account(p_token uuid, p_crew_id uuid, p_member_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; c public.crews;
begin
    s := private.require_session(p_token, array['project_head']);
    select * into c from public.crews where id = p_crew_id and event_id = s.event_id;
    if not found then raise exception 'That crew was not found.'; end if;
    if p_member_id is null then
        update public.crews set head_failed = 0, head_locked = false where id = c.id;
    else
        update public.members set failed_attempts = 0, locked = false where id = p_member_id and crew_id = c.id;
        if not found then raise exception 'That member was not found.'; end if;
    end if;
    return jsonb_build_object('ok', true);
end $$;

create or replace function public.remove_member(p_token uuid, p_member_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    s := private.require_session(p_token, array['project_head']);
    delete from public.members m using public.crews c
     where m.id = p_member_id and c.id = m.crew_id and c.event_id = s.event_id;
    if not found then raise exception 'That member was not found.'; end if;
    return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Tasks
--   Event Head  -> assigns to a crew head   (p_crew_id, p_member_id = null)
--   Crew Head   -> assigns to a member      (p_member_id)
-- ---------------------------------------------------------------------

create or replace function public.add_task(p_token uuid, p_crew_id uuid, p_member_id uuid, p_text text, p_deadline date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; c public.crews; new_id uuid; txt text := trim(coalesce(p_text, ''));
begin
    s := private.require_session(p_token, array['project_head', 'head']);
    if txt = '' then raise exception 'Please describe the task.'; end if;
    if length(txt) > 500 then raise exception 'The task description is too long (max 500 characters).'; end if;
    if p_deadline is not null and p_deadline < current_date - 1 then
        raise exception 'The deadline cannot be in the past.';
    end if;

    if s.role = 'project_head' then
        if p_member_id is not null then
            raise exception 'Event Heads assign tasks to crew heads, not directly to members.';
        end if;
        select * into c from public.crews where id = p_crew_id and event_id = s.event_id;
        if not found then raise exception 'That crew was not found.'; end if;
        insert into public.tasks (crew_id, member_id, text, deadline) values (c.id, null, txt, p_deadline) returning id into new_id;
    else
        if not exists (select 1 from public.members where id = p_member_id and crew_id = s.crew_id) then
            raise exception 'That member is not in your crew.';
        end if;
        insert into public.tasks (crew_id, member_id, text, deadline) values (s.crew_id, p_member_id, txt, p_deadline) returning id into new_id;
    end if;
    return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- The person a task is assigned to ticks it on / off
create or replace function public.toggle_task(p_token uuid, p_task_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; new_done boolean;
begin
    s := private.require_session(p_token, array['head', 'member']);
    update public.tasks
       set done = not done
     where id = p_task_id
       and ((s.role = 'member' and member_id = s.member_id)
         or (s.role = 'head' and member_id is null and crew_id = s.crew_id))
    returning done into new_done;
    if not found then raise exception 'You cannot change this task.'; end if;
    return jsonb_build_object('ok', true, 'done', new_done);
end $$;

-- Whoever assigned a task can delete it
create or replace function public.delete_task(p_token uuid, p_task_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    s := private.require_session(p_token, array['project_head', 'head']);
    if s.role = 'project_head' then
        delete from public.tasks t using public.crews c
         where t.id = p_task_id and t.member_id is null and c.id = t.crew_id and c.event_id = s.event_id;
    else
        delete from public.tasks where id = p_task_id and member_id is not null and crew_id = s.crew_id;
    end if;
    if not found then raise exception 'You cannot delete this task.'; end if;
    return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- LOGOS: fetched separately (they are big) and only when something changed
-- ---------------------------------------------------------------------

create or replace function public.get_society_logos()
returns jsonb language sql security definer stable set search_path = public, extensions as $$
    select coalesce(jsonb_object_agg(key, image_url) filter (where image_url is not null), '{}'::jsonb)
    from public.societies
$$;

-- ---------------------------------------------------------------------
-- SITE ADMIN: manages the societies
-- ---------------------------------------------------------------------

create or replace function private.check_image(p_image text)
returns void language plpgsql immutable as $$
begin
    if p_image is null or p_image = '' then return; end if;
    if length(p_image) > 150000 then
        raise exception 'The logo image is too large. Please choose a smaller picture.';
    end if;
    if p_image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then
        raise exception 'The logo must be a PNG, JPEG or WebP image.';
    end if;
end $$;

create or replace function public.admin_login(p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a public.site_admin; tok uuid; n int;
begin
    perform private.cleanup_sessions();
    select * into a from public.site_admin where id = 1;
    if not found then
        return jsonb_build_object('ok', false, 'code', 'NOT_SET_UP',
            'error', 'The site admin password has not been set up yet. Run supabase/set_admin_password.sql in the Supabase SQL editor.');
    end if;
    if a.locked_until is not null and a.locked_until > now() then
        return private.fail('Too many wrong attempts. Please try again in a few minutes.');
    end if;
    if a.admin_hash = crypt(coalesce(p_password, ''), a.admin_hash) then
        update public.site_admin set failed_attempts = 0, locked_until = null where id = 1;
        insert into public.sessions (role, club) values ('admin', '') returning token into tok;
        return jsonb_build_object('ok', true, 'token', tok);
    end if;
    n := a.failed_attempts + 1;
    if n >= 5 then
        update public.site_admin set failed_attempts = 0, locked_until = now() + interval '10 minutes' where id = 1;
        return private.fail('Too many wrong attempts. Admin login is locked for 10 minutes.');
    end if;
    update public.site_admin set failed_attempts = n where id = 1;
    return private.fail('Incorrect admin password.');
end $$;

drop function if exists public.add_society(uuid, text, text, text);
create or replace function public.add_society(p_token uuid, p_key text, p_name text, p_image text, p_exco_password text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; k text := trim(coalesce(p_key, '')); nm text := trim(coalesce(p_name, ''));
begin
    s := private.require_session(p_token, array['admin']);
    if k !~ '^[A-Za-z0-9]{2,20}$' then
        raise exception 'The short key must be 2 to 20 letters or numbers, with no spaces.';
    end if;
    if length(nm) < 2 or length(nm) > 60 then
        raise exception 'The society name must be 2 to 60 characters long.';
    end if;
    perform private.check_image(p_image);
    if p_exco_password is not null then perform private.check_password(p_exco_password); end if;
    if exists (select 1 from public.societies where lower(key) = lower(k)) then
        raise exception 'A society with the key "%" already exists.', k;
    end if;
    if exists (select 1 from public.societies where lower(name) = lower(nm)) then
        raise exception 'A society named "%" already exists.', nm;
    end if;
    insert into public.societies (key, name, image_url, sort_order)
    values (k, nm, nullif(p_image, ''), coalesce((select max(sort_order) from public.societies), 0) + 1);
    if p_exco_password is not null then
        insert into public.club_settings (club, exco_hash) values (k, crypt(p_exco_password, gen_salt('bf')))
        on conflict (club) do update set exco_hash = excluded.exco_hash, failed_attempts = 0, locked_until = null;
    end if;
    return jsonb_build_object('ok', true, 'key', k);
end $$;

-- p_image: null = keep the current logo, '' = remove it, otherwise the new logo
create or replace function public.update_society(p_token uuid, p_key text, p_name text, p_image text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; nm text := trim(coalesce(p_name, ''));
begin
    s := private.require_session(p_token, array['admin']);
    if length(nm) < 2 or length(nm) > 60 then
        raise exception 'The society name must be 2 to 60 characters long.';
    end if;
    perform private.check_image(p_image);
    if exists (select 1 from public.societies where lower(name) = lower(nm) and key <> p_key) then
        raise exception 'A society named "%" already exists.', nm;
    end if;
    update public.societies
       set name = nm,
           image_url = case when p_image is null then image_url else nullif(p_image, '') end,
           updated_at = now()
     where key = p_key;
    if not found then raise exception 'That society was not found.'; end if;
    return jsonb_build_object('ok', true);
end $$;

-- Deletes the society AND all its events, crews, members and tasks
create or replace function public.delete_society(p_token uuid, p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions; removed int;
begin
    s := private.require_session(p_token, array['admin']);
    if not exists (select 1 from public.societies where key = p_key) then
        raise exception 'That society was not found.';
    end if;
    delete from public.events where club = p_key;
    get diagnostics removed = row_count;
    delete from public.club_settings where club = p_key;
    delete from public.sessions where club = p_key;
    delete from public.societies where key = p_key;
    return jsonb_build_object('ok', true, 'eventsRemoved', removed);
end $$;

-- For an ExCo who forgot the password: clears it so a new one can be created.
-- Sets (or changes) a society's ExCo password. Only the site admin can do this; the current ExCo is logged out.
create or replace function public.set_exco_password(p_token uuid, p_key text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    s := private.require_session(p_token, array['admin']);
    perform private.check_password(p_password);
    if not exists (select 1 from public.societies where key = p_key) then
        raise exception 'That society was not found.';
    end if;
    insert into public.club_settings (club, exco_hash) values (p_key, crypt(p_password, gen_salt('bf')))
    on conflict (club) do update set exco_hash = excluded.exco_hash, failed_attempts = 0, locked_until = null;
    delete from public.sessions where role = 'exco' and club = p_key;
    return jsonb_build_object('ok', true);
end $$;

create or replace function public.reset_exco_password(p_token uuid, p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.sessions;
begin
    s := private.require_session(p_token, array['admin']);
    if not exists (select 1 from public.societies where key = p_key) then
        raise exception 'That society was not found.';
    end if;
    update public.club_settings set exco_hash = null, failed_attempts = 0, locked_until = null where club = p_key;
    delete from public.sessions where role = 'exco' and club = p_key;
    return jsonb_build_object('ok', true);
end $$;
