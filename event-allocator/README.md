
## AI assistant (free Gemini chatbot)

A floating "Ask AI" button answers questions about societies, events, crews and how to use the site.

1. Get a free key at https://aistudio.google.com (Create API key).
2. In Vercel: Project -> Settings -> Environment Variables, add `GEMINI_API_KEY` (never use a `VITE_` prefix, or the key would reach the browser). Apply to Production, then **Redeploy**.
3. The function `api/chat.js` reuses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (or `SUPABASE_URL` / `SUPABASE_ANON_KEY` if you set them).
4. Optional variables: `GEMINI_MODEL` (default `gemini-2.5-flash`) and `CHAT_INCLUDE_TASKS=true`.
   By default the bot sees only public data (society, event and crew names, progress counts). With `CHAT_INCLUDE_TASKS=true` a logged-in user's questions also include the task text that user is allowed to see. On the free Gemini tier Google may use prompts to improve its products, so leave this off unless you accept that.
5. The bot is read-only, limited to 15 questions per minute per visitor, and message length is capped at 500 characters.

`npm run dev` does not serve `/api/chat` (the chat shows an error locally). Test it on the deployed site, or with `npx vercel dev`.
