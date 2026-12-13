# Saved (website)

Website version of Saved. Visitors' libraries stay in their own browser; screenshots are read by Claude through `api/claude.js`, using the `ANTHROPIC_API_KEY` set in Vercel (Settings → Environment Variables).

- `public/index.html` is a small loader; `public/app.bin` is the gzipped app (built from `/mnt/project-files/saved-app/saved.html` by `build.py`).
- `SAVED_LIMIT_PER_HOUR` (optional) caps Claude calls per visitor per hour (default 40).
- Set a monthly spend limit for the key in the Claude Console.
- Sharing: the installed app is a share target (`share_target` in `public/manifest.webmanifest`). `public/sw.js` keeps what was shared and the app picks it up on open. Shared or pasted Instagram links are opened by `api/link.js`, which returns the post's picture and caption when the post is public. iPhone and iPad don't offer web apps in the Share menu, so there people paste the link instead.
