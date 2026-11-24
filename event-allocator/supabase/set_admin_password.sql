-- =====================================================================
-- Set (or change) the SITE ADMIN password
--
-- 1. In the line  new_password text := $pw$...$pw$;  below, replace the text
--    between $pw$ and $pw$ with your own password (at least 8 characters).
-- 2. Supabase dashboard -> SQL Editor -> New query -> paste -> Run.
-- 3. Then DELETE your password from the query (do not leave it in the editor / history).
--
-- Run it again any time to change the password.
-- The password is stored as a bcrypt hash. It can not be set from the website,
-- so nobody else can claim the admin account.
-- =====================================================================

do $$
declare
    new_password text := $pw$CHANGE-THIS-PASSWORD$pw$;
begin
    if new_password = 'CHANGE-THIS-PASSWORD' or length(new_password) < 8 then
        raise exception 'Please put your own password (at least 8 characters) in the new_password line, then run again.';
    end if;

    insert into public.site_admin (id, admin_hash)
    values (1, extensions.crypt(new_password, extensions.gen_salt('bf')))
    on conflict (id) do update
        set admin_hash = excluded.admin_hash, failed_attempts = 0, locked_until = null;

    -- log out any admin who is currently signed in
    delete from public.sessions where role = 'admin';
end $$;
