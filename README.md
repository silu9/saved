# Saved (website)

Website version of Saved. Visitors' libraries stay in their own browser; screenshots are read by Claude through `api/claude.js`, using the `ANTHROPIC_API_KEY` set in Vercel (Settings → Environment Variables).

- `public/index.html` is a small loader; `public/app.bin` is the gzipped app (built from `/mnt/project-files/saved-app/saved.html` by `build.py`).
- `SAVED_LIMIT_PER_HOUR` (optional) caps Claude calls per visitor per hour (default 40).
- Set a monthly spend limit for the key in the Claude Console.
