# SocietySync

Plan club events, assign tasks and track progress.
React + Vite on the front, Supabase (PostgreSQL) as the database.

## 1. Set up the database (once)

1. Create a free project at https://supabase.com
2. Open **SQL Editor → New query**, paste the whole file `supabase/schema.sql` and press **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. Copy `.env.example` to a new file named `.env` and paste the two values in:

```
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

### Already ran an older `schema.sql`? Do this before deploying the new website

Run the **new** `supabase/schema.sql` again in the SQL Editor. It is safe to re-run: your events, tasks
and passwords are kept, and the six original societies are added to the new societies table.
(The new website needs this update, otherwise it shows "The database needs an update".)

## 2. Site admin: add / edit / remove societies

Societies are managed inside the website by the **site admin**.

1. Open `supabase/set_admin_password.sql`, replace `CHANGE-THIS-PASSWORD` with your own password
   (at least 8 characters), paste it in the SQL Editor and **Run**. Then delete your password from the editor.
   Run it again any time to change the password. The password can not be set from the website, so nobody can claim it.
2. On the home page click **Site admin** (bottom of the page) and log in.
3. **+ Add society**: name, short code (letters/numbers, can not be changed later), the **ExCo password** and an
   optional logo (it is shrunk automatically). You can also edit a society, set/change its ExCo password,
   remove ExCo access, or delete the society.

**ExCo passwords are given by the site admin.** Nobody can create an ExCo password from the website, so a stranger can
not register first and take over a society. After updating an existing site, societies that never had an ExCo password
(and any you do not trust) need one from the admin page: **Set / Change ExCo password**, then give it to that ExCo.

Notes: deleting a society also deletes all its events, crews, members and tasks. Changing an ExCo password logs the old ExCo out.
5 wrong admin passwords lock admin login for 10 minutes.

## 3. Run the website

```
npm install
npm run dev
```

Open the `http://localhost:5173/` link shown in the terminal.
(Restart `npm run dev` whenever you change `.env`.)

## How the database is protected

- Passwords are stored as bcrypt hashes, never as plain text.
- Row Level Security is on for every table and there are no policies, so the public anon key
  cannot read or write the tables directly.
- The website only calls the SQL functions in `supabase/schema.sql`. Each function checks the
  login session and the role (ExCo, Event Head, Crew Head, Member) before it does anything.
- Task descriptions are only sent to the people who may see them.
- 3 wrong passwords lock a crew head / member account (the Event Head can unlock it).
  5 wrong passwords lock ExCo / Event Head login for 10 minutes.

## Project layout

| File | What it does |
| --- | --- |
| `supabase/schema.sql` | Tables, security rules and all database functions |
| `supabase/set_admin_password.sql` | Sets the site admin password (run in the SQL Editor) |
| `src/api.js` | The only file that talks to the database |
| `src/image.js` | Shrinks an uploaded logo to a small square |
| `src/App.jsx` | Screens and navigation |
| `src/components.jsx` | Reusable UI pieces (dialogs, toasts, tabs ...) |
| `src/utils.js` | Constants and helper functions |

## Notes

- Never put the Supabase **service_role** key in this project. Only the anon key belongs in `.env`.
- ExCo passwords are set only by the site admin (see section 2).
- Free Supabase projects pause after about a week without activity; open the Supabase dashboard to resume.
