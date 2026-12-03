Radar: accounts + Free/VIP plans + admin + 32 tools (Flask + SQLite)

SETUP (Termux):  pkg update -y && pkg install -y python git clang rust libxml2 libxslt libffi openssl unzip
                 pip install --upgrade pip && pip install -r requirements.txt
SETUP (Linux):   sudo apt install -y python3 python3-venv python3-pip
                 python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt
RUN:             python app.py      then open http://127.0.0.1:5000

FIRST LOGIN
  Starter admin: mark73 / admin  (must set a new password at first login; that first login only
  works from the device running app.py).

HOW THE SITE FLOWS
  First visit: login/register page (or "Browse as guest").
  Tools tab: guests get a login/register popup. After login you see two plans:
    Free  = the 5 tools marked "free" in tools.json
    VIP   = all 32 tools (admin gives VIP, with optional days)
  CHANGE THE FREE TOOLS: open tools.json and set "tier":"free" or "tier":"vip" on any tool. Restart app.py.
  Tool names/descriptions are in tools.json too.

RESULT STYLES
  Each tool shows its result in the style of the kind of tool it replaces: terminal windows for command-line
  style tools (Social Hunter, Email Footprint, Host Harvester, Surface Mapper, Recon Console, Handle Tracer's
  Console tab, Photo Metadata), WHOIS text, host pages, verdict rings, breach cards, entity graphs, archive
  calendars, summary tables and a sun-path chart for the rest. Layouts live in app.js (the V.* functions)
  and style.css. No tool names or logos are shown.

WHAT RUNS WHERE
  Works with just this app + internet on the server (no keys):
    Domain Lookup, Site Time Machine, Host Harvester, Surface Mapper, Device Radar, Auto Recon,
    Link Mapper, Recon Console
  Works fully in the browser (no server calls): Sun & Shadow, Photo Metadata, Dork Builder
  Needs a package installed (already in requirements.txt except the last two):
    Handle Tracer (maigret).  Social Hunter: pip install sherlock-project.  Email Footprint: pip install holehe
  Needs an API key (export before running app.py; admins see which one is missing):
    Asset Scanner   CENSYS_ID + CENSYS_SECRET
    Tech Profiler   BUILTWITH_KEY
    Threat Check    VT_API_KEY
    Breach Check    HIBP_KEY
    Company Mail Finder  HUNTER_KEY
    Geo Locator     GEO_API_TOKEN
  Guided lookups (open an outside page in a new tab; q is passed when the page supports it):
    Resource Atlas, Contact Scout, Name Sweep, Post Digger, Mention Monitor, Profile Viewer,
    Search Toolkit, Satellite View, Image Hunter, Image Origin, Face Finder, Leak Search
    (their destinations live in app.py, dict GO)

SECURITY BUILT IN
  PBKDF2-SHA256 (600k) password hashes, parameterized SQL only, signed HttpOnly + SameSite=Strict
  cookies, CSRF token + Origin check, login/register/tool rate limits, lockout, generic login errors,
  new session on login, sessions end when a role/password changes, roles and plans re-checked on the
  server for every request (the browser is never trusted), strict CSP (no inline scripts), tools only
  call fixed https hosts (no user-supplied URLs), tool errors hidden from non-admins, private files
  never served. Going public? Use HTTPS (reverse proxy) and set RADAR_HTTPS=1.
  Optional env vars: RADAR_SECRET, RADAR_DB, RADAR_HTTPS.  Back up radar.db and secret.key.

LICENSES / TERMS
  Handle Tracer uses the open-source Maigret package (MIT). Keep the license files pip installs.
  Several tools call third-party services; check their terms before selling access to them.
  Use the people-search tools on yourself, or with a legitimate reason and consent.
