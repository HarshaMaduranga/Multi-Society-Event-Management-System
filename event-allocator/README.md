# ClubSync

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

## 2. Run the website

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
| `src/api.js` | The only file that talks to the database |
| `src/App.jsx` | Screens and navigation |
| `src/components.jsx` | Reusable UI pieces (dialogs, toasts, tabs ...) |
| `src/utils.js` | Constants and helper functions |

## Notes

- Never put the Supabase **service_role** key in this project. Only the anon key belongs in `.env`.
- The first person to create an ExCo password for a club becomes that club's ExCo, so set it up straight away.
- Free Supabase projects pause after about a week without activity; open the Supabase dashboard to resume.
