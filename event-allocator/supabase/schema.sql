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
    role       text not null check (role in ('exco', 'project_head', 'head', 'member')),
    club       text not null,
    event_id   uuid,
    crew_id    uuid,
    member_id  uuid,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '12 hours'
);

-- Lock everything down: no direct access from the browser
alter table public.club_settings enable row level security;
alter table public.events        enable row level security;
alter table public.crews         enable row level security;
alter table public.members       enable row level security;
alter table public.tasks         enable row level security;
alter table public.sessions      enable row level security;

revoke all on public.club_settings, public.events, public.crews,
              public.members, public.tasks, public.sessions from anon, authenticated;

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
        return jsonb_build_object('ok', false, 'code', 'NO_PASSWORD', 'error', 'No ExCo password exists for this club yet.');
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
create or replace function public.exco_setup(p_club text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare tok uuid; done_row text;
begin
    perform private.cleanup_sessions();
    perform private.check_password(p_password);
    insert into public.club_settings (club, exco_hash)
    values (p_club, crypt(p_password, gen_salt('bf')))
    on conflict (club) do update set exco_hash = excluded.exco_hash
        where public.club_settings.exco_hash is null
    returning club into done_row;
    if done_row is null then
        return private.fail('An ExCo password already exists for this club. Please log in instead.');
    end if;
    insert into public.sessions (role, club) values ('exco', p_club) returning token into tok;
    return jsonb_build_object('ok', true, 'token', tok);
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
