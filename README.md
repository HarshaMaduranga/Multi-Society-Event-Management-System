<p align="center">
  <img src="event-allocator/public/logo-full.png" alt="SocietySync logo" width="360">
</p>

<h1 align="center">SocietySync</h1>

<p align="center"><b>One platform. Every society. Every event.</b><br>
Plan university society events, assign tasks down the chain of command and track progress in one place.</p>

<p align="center"><a href="https://societysync-liard.vercel.app/">Live demo</a></p>

---

## Contents

1. [What it does](#what-it-does)
2. [Roles](#roles)
3. [Tech stack](#tech-stack)
4. [Architecture](#architecture)
5. [Getting started](#getting-started)
6. [Site admin and society management](#site-admin-and-society-management)
7. [AI assistant (free Gemini chatbot)](#ai-assistant-free-gemini-chatbot)
8. [Deploy on Vercel](#deploy-on-vercel)
9. [Security](#security)
10. [Project layout](#project-layout)
11. [Quality checks](#quality-checks)
12. [Known limits and ideas](#known-limits-and-ideas)

## What it does

- **Multi-society:** several societies share one site, each with its own logo, events and ExCo.
- **Events and crews:** create an event with crews, crew heads and members.
- **Task assignment:** tasks with text and an optional deadline, assigned down the chain of command.
- **Progress tracking:** totals, pending, overdue and done, with a progress bar for every person.
- **Account control:** password reset, automatic lock after wrong attempts, unlock by the head.
- **Society management:** the site admin adds, edits and removes societies and gives each ExCo its password.
- **AI assistant:** a free chatbot answers questions about societies, events and crews, and gives general how-to tips for running events.

## Roles

| Role | Logs in with | Can |
| --- | --- | --- |
| Member | Name + password | See and tick own tasks |
| Crew Head | Crew + password | Assign tasks to own crew members |
| Event Head | Username + password | Manage one event and its crews |
| ExCo | Password given by the site admin | Create and delete events of the society |
| Site admin | Admin password (set with SQL only) | Manage societies and ExCo access |

## Tech stack

| Layer | Technology |
| --- | --- |
| Front end | React + Vite, plain CSS with design variables, custom navigation stack |
| Back end and database | Supabase (PostgreSQL): tables, security and business rules as SQL functions (PL/pgSQL), bcrypt via `pgcrypto` |
| Serverless | One Vercel function (`api/chat.js`) for the chatbot |
| AI | Google Gemini API (free tier) |
| Hosting | Vercel, deployed automatically from GitHub |
| Tooling | ESLint, Vite build |

## Architecture

```mermaid
flowchart LR
    B[Browser<br>React app] -- RPC over HTTPS --> S[Supabase API]
    S -- SQL functions --> D[(PostgreSQL<br>closed tables)]
    B -- question + token --> F[Vercel function<br>/api/chat]
    F -- get_snapshot token --> S
    F -- prompt --> G[Gemini API]
```

The browser never touches the tables. It can only call named SQL functions, and each function checks the session token and the role before doing anything.

## Getting started

### 1. Database (once)

1. Create a free project at <https://supabase.com>.
2. Open **SQL Editor, New query**, paste the whole file `event-allocator/supabase/schema.sql` and press **Run**.
3. Open **Project Settings, API** and copy the **Project URL** and the **anon public** key.
4. In `event-allocator/`, copy `.env.example` to `.env` and fill it in:

```
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

> **Updating an existing database?** Run the new `schema.sql` again. It is safe to re-run: events, tasks and passwords are kept.

### 2. Run the website

```bash
cd event-allocator
npm install
npm run dev
```

Open the `http://localhost:5173/` link shown in the terminal (restart `npm run dev` after changing `.env`).

## Site admin and society management

1. Open `event-allocator/supabase/set_admin_password.sql`, replace `CHANGE-THIS-PASSWORD` with your own password (at least 8 characters), paste it in the SQL Editor and **Run**. Delete the password from the editor afterwards. Run it again any time to change the password.
2. On the home page click **Site admin** (bottom of the page) and log in.
3. **+ Add society:** name, short code (cannot be changed later), the **ExCo password** and an optional logo (shrunk automatically).

The admin password cannot be set from the website, so nobody can claim it. ExCo passwords are also given only by the admin, so a stranger cannot register first and take over a society.

Notes: deleting a society deletes all its events, crews, members and tasks. Changing an ExCo password logs the old ExCo out. Five wrong admin passwords lock admin login for 10 minutes.

## AI assistant (free Gemini chatbot)

A floating **Ask AI** button answers questions about societies, events, crews and how to use the site. For how-to questions about running events (for example "how to create a registration form") it gives general step-by-step tips and says they are not a SocietySync feature. It politely declines unrelated topics.

1. Get a free key at <https://aistudio.google.com> (Create API key).
2. In Vercel: **Project, Settings, Environment Variables**, add `GEMINI_API_KEY`. Never use a `VITE_` prefix, or the key would reach the browser. Then **Redeploy**.
3. `api/chat.js` reuses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

| Variable | Required | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | yes | Google AI Studio key (server side only) |
| `GEMINI_MODEL` | no | Model tried first. Otherwise `gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-flash-latest`, `gemini-2.5-flash` are tried in order |
| `CHAT_INCLUDE_TASKS` | no | `true` lets the bot see task text that the logged-in user may see. Off by default |
| `CHAT_DEBUG` | no | `true` shows Google's error text in the chat while testing |

How it stays safe:

- The bot sees only public data (society, event and crew names, progress counts) unless `CHAT_INCLUDE_TASKS=true`. It gets data through `get_snapshot` with the user's own token, so it never sees more than that user.
- It is read-only, limited to 15 questions per minute per visitor, and a question is at most 500 characters.
- On the free Gemini tier Google may use prompts to improve its products, so keep `CHAT_INCLUDE_TASKS` off unless you accept that.
- To change what the bot may answer, edit `RULES` in `event-allocator/api/chat.js`.

`npm run dev` does not serve `/api/chat`; the chat shows an error locally. Test it on the deployed site or with `npx vercel dev`.

## Deploy on Vercel

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `event-allocator`.
3. Framework preset: **Vite** (build command `npm run build`, output `dist`).
4. Add environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and, for the chatbot, `GEMINI_API_KEY`.
5. Every push to `main` is built and deployed automatically. After changing an environment variable, redeploy.

## Security

- Passwords are stored as bcrypt hashes, never as plain text.
- Row Level Security is on for every table and there are no policies, so the public anon key cannot read or write tables directly.
- The website only calls the SQL functions in `schema.sql`; each checks the session and role (ExCo, Event Head, Crew Head, Member, admin).
- Task descriptions are sent only to the people who may see them.
- 3 wrong passwords lock a crew head or member account (the Event Head can unlock it). 5 wrong passwords lock ExCo, Event Head or admin login for 10 minutes.
- Never put the Supabase **service_role** key in this project. Only the anon key belongs in `.env`.

## Project layout

| Path | What it does |
| --- | --- |
| `event-allocator/supabase/schema.sql` | Tables, security rules and all database functions |
| `event-allocator/supabase/set_admin_password.sql` | Sets the site admin password (run in the SQL Editor) |
| `event-allocator/api/chat.js` | Chatbot serverless function (Gemini key stays here) |
| `event-allocator/src/App.jsx` | Screens and navigation |
| `event-allocator/src/ChatWidget.jsx` | Floating chat window |
| `event-allocator/src/api.js` | The only file that talks to the database |
| `event-allocator/src/components.jsx` | Reusable UI pieces (dialogs, toasts, tabs) |
| `event-allocator/src/image.js` | Shrinks an uploaded logo to a small square |
| `event-allocator/src/utils.js` | Constants and helper functions |
| `event-allocator/public/` | Logo, favicons, hero banner, society images |

## Quality checks

```bash
cd event-allocator
npm run lint    # ESLint
npm run build   # production build
```

During development the SQL functions and the user interface were also tested locally with a PostgreSQL engine (PGlite) and Playwright browser tests. These test scripts are not part of this repository.

## Known limits and ideas

- Free Supabase projects pause after about a week without activity; open the Supabase dashboard to resume.
- The chatbot depends on the free Gemini tier, so quotas and model names can change. Its rate limit is per server instance, not global.
- The bot does not know Event Head display names, because the database stores only their login usernames.
- Ideas: notifications, task comments, an Event Head display name, a trial with real societies.
