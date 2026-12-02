/* ─────────────────────────────────────────────────────
   LOCAL DEVELOPMENT CONFIG

   1. Copy this file → config.js  (config.js is gitignored, never committed)
   2. Get a YouTube Data API v3 key:
        console.cloud.google.com → Create project → Enable "YouTube Data API v3"
        → Credentials → Create API key
        → Restrict it: API restrictions → YouTube Data API v3
                       HTTP referrers → your domain (e.g. nxrnt.github.io)
   3. Paste the key below.

   On GitHub: add a repository secret named YT_API_KEY
   (Settings → Secrets and variables → Actions → New repository secret).
   The deploy workflow injects it automatically — you never commit the key.
   ───────────────────────────────────────────────────── */
window.YT_CONFIG = {
  apiKey: '',
};
