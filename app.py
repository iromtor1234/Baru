import base64, importlib.util, ipaddress, json, os, re, secrets, sqlite3, shutil, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlparse
from flask import Flask, g, jsonify, redirect, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash

BASE = Path(__file__).parent.resolve()
DB_PATH = Path(os.environ.get("RADAR_DB") or BASE / "radar.db")
FILES = {"index.html", "style.css", "bg.js", "app.js", "tools.json"}
NAME_RE = re.compile(r"^[A-Za-z0-9_]{3,20}$")                 # account usernames
TARGET_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,38}$")  # usernames to trace
ROLES = ("visitor", "vip", "admin")
HASH = "pbkdf2:sha256:600000"
ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
IMG_KEYS = ("image", "avatar", "photo", "picture", "thumbnail")
# tools.json decides names, kinds and tiers ("free" or "vip"): edit the "tier" values to change who gets what
CAT = {t["id"]: t for t in json.loads((BASE / "tools.json").read_text(encoding="utf-8"))}
DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,24}$")
EMAIL_RE = re.compile(r"^[^\s@]{1,64}@[^\s@]{1,200}\.[^\s@]{2,24}$")
COORD_RE = re.compile(r"^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$")


def load_secret():
    if os.environ.get("RADAR_SECRET"):
        return os.environ["RADAR_SECRET"]
    f = BASE / "secret.key"
    if not f.exists():
        f.write_text(secrets.token_hex(32))
        os.chmod(f, 0o600)
    return f.read_text().strip()


app = Flask(__name__)
app.config.update(
    SECRET_KEY=load_secret(), SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict",
    SESSION_COOKIE_SECURE=os.environ.get("RADAR_HTTPS") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=8), MAX_CONTENT_LENGTH=8 * 1024 * 1024)

# ---------------------------------------------------------------- database
SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  pw TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'visitor' CHECK(role IN ('visitor','vip','admin')),
  vip_until REAL,
  must_change INTEGER NOT NULL DEFAULT 0,
  sess INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fails(k TEXT NOT NULL, ts REAL NOT NULL);
CREATE INDEX IF NOT EXISTS fails_k ON fails(k, ts);
CREATE TABLE IF NOT EXISTS audit(ts TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);
"""


def now_s():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")


def hash_pw(p):
    return generate_password_hash(p, method=HASH)


DUMMY = hash_pw("dummy-password-for-timing")


def new_uid(con):
    while True:
        uid = "U" + "".join(secrets.choice(ALPHA) for _ in range(8))
        if not con.execute("SELECT 1 FROM users WHERE uid=?", (uid,)).fetchone():
            return uid


def init_db():
    con = sqlite3.connect(DB_PATH)
    con.executescript(SCHEMA)
    if not con.execute("SELECT 1 FROM users WHERE username='mark73'").fetchone():
        # starter admin: must set a new password at first login (only allowed from this machine)
        con.execute("INSERT INTO users(uid,username,pw,role,must_change,created) VALUES(?,?,?,?,1,?)",
                    (new_uid(con), "mark73", hash_pw("admin"), "admin", now_s()))
    con.commit()
    con.close()
    try:
        os.chmod(DB_PATH, 0o600)
    except OSError:
        pass


def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH, timeout=10)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_):
    con = g.pop("db", None)
    if con:
        con.close()


# ---------------------------------------------------------------- helpers
def body():
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def eff_role(u):
    if u["role"] == "vip" and u["vip_until"] and u["vip_until"] < time.time():
        return "visitor"
    return u["role"]


def public(u):
    return {"uid": u["uid"], "username": u["username"], "role": eff_role(u), "vip_until": u["vip_until"],
            "must_change": bool(u["must_change"]), "created": u["created"]}


def is_local():
    return request.remote_addr in ("127.0.0.1", "::1") and not request.headers.get("X-Forwarded-For")


def too_many(key, limit, window):
    n = db().execute("SELECT COUNT(*) FROM fails WHERE k=? AND ts>?", (key, time.time() - window)).fetchone()[0]
    return n >= limit


def note(key):
    db().execute("INSERT INTO fails(k,ts) VALUES(?,?)", (key, time.time()))
    db().execute("DELETE FROM fails WHERE ts<?", (time.time() - 86400,))
    db().commit()


def pw_error(pw, name):
    if not 8 <= len(pw) <= 128:
        return "Password must be 8 to 128 characters."
    if not (re.search(r"[A-Za-z]", pw) and re.search(r"\d", pw)):
        return "Password needs at least one letter and one number."
    if pw.lower() == name.lower():
        return "Password cannot be your username."


def current_user():
    uid = session.get("uid")
    if not uid:
        return None
    u = db().execute("SELECT * FROM users WHERE uid=?", (uid,)).fetchone()
    if not u or u["sess"] != session.get("sv"):
        session.clear()
        return None
    return u


def start_session(u):
    session.clear()  # new session on every login: no fixation
    session.permanent = True
    session.update(uid=u["uid"], sv=u["sess"], csrf=secrets.token_urlsafe(32))


def need(*roles):
    """Every protected route re-reads the user and role from the database."""
    def deco(f):
        @wraps(f)
        def w(*a, **k):
            u = current_user()
            if not u:
                return jsonify(error="Please sign in."), 401
            if u["must_change"] and request.endpoint not in ("change_pw", "logout"):
                return jsonify(error="Change your password first.", must_change=True), 403
            if roles and eff_role(u) not in roles:
                if "vip" in roles:
                    return jsonify(error="This needs a VIP account.", premium=True), 403
                return jsonify(error="Not allowed."), 403
            return f(u, *a, **k)
        return w
    return deco


def audit(actor, action, target):
    db().execute("INSERT INTO audit VALUES(?,?,?,?)", (now_s(), actor, action, target))
    db().commit()


# ---------------------------------------------------------------- hardening
@app.before_request
def csrf_guard():
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = request.headers.get("Origin")
    if origin and urlparse(origin).netloc != request.host:
        return jsonify(error="Blocked: bad origin."), 403
    tok = session.get("csrf") or ""
    sent = request.headers.get("X-CSRF-Token", "")
    if not tok or not secrets.compare_digest(tok.encode(), sent.encode()):
        return jsonify(error="Session expired. Reload the page."), 403


@app.after_request
def secure_headers(r):
    r.headers["Content-Security-Policy"] = (
        "default-src 'none'; script-src 'self' https://cdnjs.cloudflare.com; "
        "style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
        "img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["X-Frame-Options"] = "DENY"
    r.headers["Referrer-Policy"] = "no-referrer"
    r.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.path.startswith(("/api/", "/go/")):
        r.headers["Cache-Control"] = "no-store"
    if app.config["SESSION_COOKIE_SECURE"]:
        r.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return r


@app.errorhandler(413)
def too_big(_):
    return jsonify(error="That file is too large (max 8 MB)."), 413


# ---------------------------------------------------------------- pages
@app.get("/")
def home():
    return send_from_directory(BASE, "index.html")


@app.get("/<name>")
def assets(name):
    if name not in FILES:  # nothing else is ever served (no app.py, no database)
        return "Not found", 404
    return send_from_directory(BASE, name)


# ---------------------------------------------------------------- accounts
@app.get("/api/me")
def me():
    u = current_user()
    session.setdefault("csrf", secrets.token_urlsafe(32))
    return jsonify(user=public(u) if u else None, csrf=session["csrf"])


@app.post("/api/login")
def login():
    d = body()
    name, pw = str(d.get("username", ""))[:40], str(d.get("password", ""))[:200]
    ip = request.remote_addr or "?"
    k1, k2 = f"l|{ip}|{name.lower()}", f"l|{ip}"
    if too_many(k1, 5, 900) or too_many(k2, 25, 900):
        return jsonify(error="Too many attempts. Try again in 15 minutes."), 429
    u = db().execute("SELECT * FROM users WHERE username=?", (name,)).fetchone()
    ok = check_password_hash(u["pw"] if u else DUMMY, pw)  # same work whether or not the user exists
    if ok and u and u["must_change"] and not is_local():
        ok = False
    if not (ok and u):
        note(k1)
        note(k2)
        return jsonify(error="Invalid username or password."), 401
    start_session(u)
    return jsonify(user=public(u), csrf=session["csrf"])


@app.post("/api/register")
def register():
    ip = request.remote_addr or "?"
    if too_many(f"r|{ip}", 5, 3600):
        return jsonify(error="Too many sign-ups from this network. Try again later."), 429
    d = body()
    name, pw = str(d.get("username", "")).strip(), str(d.get("password", ""))
    if not NAME_RE.fullmatch(name):
        return jsonify(error="Username must be 3 to 20 letters, numbers or underscores."), 400
    err = pw_error(pw, name)
    if err:
        return jsonify(error=err), 400
    con = db()
    try:
        con.execute("INSERT INTO users(uid,username,pw,role,created) VALUES(?,?,?,?,?)",
                    (new_uid(con), name, hash_pw(pw), "visitor", now_s()))
        con.commit()
    except sqlite3.IntegrityError:
        return jsonify(error="That username is taken."), 409
    note(f"r|{ip}")
    u = con.execute("SELECT * FROM users WHERE username=?", (name,)).fetchone()
    start_session(u)
    return jsonify(user=public(u), csrf=session["csrf"])


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.post("/api/password")
@need()
def change_pw(u):
    d = body()
    cur, new = str(d.get("current", ""))[:200], str(d.get("new", ""))
    if too_many(f"p|{u['uid']}", 5, 900):
        return jsonify(error="Too many attempts. Try again later."), 429
    if not check_password_hash(u["pw"], cur):
        note(f"p|{u['uid']}")
        return jsonify(error="Current password is wrong."), 403
    err = pw_error(new, u["username"]) or ("Choose a different password." if new == cur else None)
    if err:
        return jsonify(error=err), 400
    db().execute("UPDATE users SET pw=?, must_change=0, sess=sess+1 WHERE id=?", (hash_pw(new), u["id"]))
    db().commit()
    session["sv"] = u["sess"] + 1
    return jsonify(ok=True)


# ---------------------------------------------------------------- admin
@app.get("/api/admin/users")
@need("admin")
def admin_users(u):
    q = (request.args.get("q") or "").strip()[:40]
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        rows = db().execute("SELECT * FROM users WHERE uid LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' "
                            "ORDER BY id LIMIT 200", (like, like)).fetchall()
    else:
        rows = db().execute("SELECT * FROM users ORDER BY id LIMIT 500").fetchall()
    log = [dict(r) for r in db().execute("SELECT ts,actor,action,target FROM audit ORDER BY rowid DESC LIMIT 10")]
    return jsonify(users=[public(r) for r in rows], audit=log)


@app.post("/api/admin/role")
@need("admin")
def admin_role(u):
    d = body()
    uid, role, days = str(d.get("uid", "")), d.get("role"), d.get("days")
    if role not in ROLES:
        return jsonify(error="Unknown role."), 400
    t = db().execute("SELECT * FROM users WHERE uid=?", (uid,)).fetchone()
    if not t:
        return jsonify(error="User not found."), 404
    if t["role"] == "admin" and role != "admin" and \
            db().execute("SELECT COUNT(*) FROM users WHERE role='admin'").fetchone()[0] <= 1:
        return jsonify(error="Keep at least one admin."), 400
    until = None
    if role == "vip" and isinstance(days, int) and not isinstance(days, bool) and 1 <= days <= 3650:
        until = time.time() + days * 86400
    db().execute("UPDATE users SET role=?, vip_until=?, sess=sess+1 WHERE uid=?", (role, until, uid))
    db().commit()
    audit(u["username"], f"role={role}" + (f" for {days}d" if until else ""), t["username"])
    if t["uid"] == u["uid"]:
        session["sv"] = t["sess"] + 1  # changing your own role keeps you signed in
    return jsonify(ok=True)  # other users must sign in again, so the new role applies at once


# ---------------------------------------------------------------- tools (VIP / admin)
slots = threading.Semaphore(2)  # max 2 scans at once


def maigret_installed():
    return importlib.util.find_spec("maigret") is not None


def pick_info(*sources):
    for src in sources:
        if isinstance(src, dict) and src:
            return {str(k)[:24]: str(v)[:90] for k, v in list(src.items())[:10]
                    if isinstance(v, (str, int, float)) and not any(w in str(k).lower() for w in IMG_KEYS)}
    return {}


def find_image(*sources):
    for src in sources:
        if not isinstance(src, dict):
            continue
        for key, val in src.items():
            if any(k in key.lower() for k in IMG_KEYS) and isinstance(val, str) and val.startswith(("http://", "https://")):
                return val
    return ""


def run_engine(username, workdir):
    base = [sys.executable, "-m", "maigret", username, "--top-sites", "100", "--json", "simple", "--timeout", "15"]
    optional = ["--no-progressbar", "--no-color", "--no-recursion", "--no-autoupdate"]
    out = ""
    for extra in (optional, []):  # retry without optional flags if this version rejects one
        p = subprocess.run(base + extra, capture_output=True, text=True, timeout=240, cwd=workdir)  # no shell
        out = ((p.stderr or "") + (p.stdout or "")).strip()
        reports = list(Path(workdir).rglob("*.json"))
        if reports:
            mine = [r for r in reports if username.lower() in r.name.lower()]
            return (mine or reports)[0], out
    return None, out


def fail(u, public_msg, detail, code):
    app.logger.error("%s | %s", public_msg, detail)
    return jsonify(error=detail if eff_role(u) == "admin" else public_msg), code  # details for admins only


@app.get("/api/trace")
@need()
def trace(u):
    if locked(u, "trace"):
        return VIP_ERR()
    username = (request.args.get("username") or "").strip()
    if not TARGET_RE.fullmatch(username):
        return jsonify(error="Invalid username. Use 1-39 letters, numbers, dots, dashes or underscores."), 400
    if not maigret_installed():
        return fail(u, "This tool isn’t set up on the server yet.",
                    f"Engine missing. Run: {sys.executable} -m pip install maigret", 503)
    if not slots.acquire(blocking=False):
        return jsonify(error="The server is busy. Try again in a moment."), 429
    try:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                report, out = run_engine(username, tmp)
            except subprocess.TimeoutExpired:
                return jsonify(error="The scan timed out. Try again."), 504
            if not report:
                return fail(u, "The scan returned no data.", "Engine made no report: " + (out[-300:] or "no output"), 500)
            raw = json.loads(report.read_text(encoding="utf-8"))
    except Exception as exc:
        return fail(u, "The scan failed.", f"Scan failed: {exc}", 500)
    finally:
        slots.release()
    found = []
    for site, d in (raw.items() if isinstance(raw, dict) else []):
        if not isinstance(d, dict):
            continue
        st = d.get("status") if isinstance(d.get("status"), dict) else {}
        state = st.get("status") or (d["status"] if isinstance(d.get("status"), str) else "Claimed")
        if str(state).lower() != "claimed":
            continue
        if d.get("is_similar") or str(d.get("username") or username).lower() != username.lower():
            continue  # only real hits for exactly this username
        url = d.get("url_user") or st.get("url") or ""
        if not url.startswith(("http://", "https://")):
            continue
        ids = (st.get("ids"), d.get("ids_data"), d.get("ids"))
        found.append({"site": site, "url": url, "image": find_image(*ids), "info": pick_info(*ids)})
    found.sort(key=lambda r: r["site"].lower())
    return jsonify(username=username, count=len(found), results=found)


def is_image(b):
    return b[:3] == b"\xff\xd8\xff" or b[:8] == b"\x89PNG\r\n\x1a\n" or (b[:4] == b"RIFF" and b[8:12] == b"WEBP")


@app.post("/api/geo")
@need()
def geo(u):
    if locked(u, "geo"):
        return VIP_ERR()
    token = os.environ.get("GEO_API_TOKEN", "").strip()
    if not token:
        return fail(u, "This tool isn’t set up on the server yet.", "No API token set. Run: export GEO_API_TOKEN=your_token", 501)
    f = request.files.get("image")
    data = f.read() if f else b""
    if not data or not is_image(data):
        return jsonify(error="Upload a JPG, PNG or WebP photo (max 8 MB)."), 400
    payload = json.dumps({"TOKEN": token, "IMAGE": base64.b64encode(data).decode(), "TOP_K": 3}).encode()
    req = urllib.request.Request("https://picarta.ai/classify", data=payload, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            res = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return fail(u, "The locator service refused the request.", f"Service HTTP {e.code}. Check the API token.", 502)
    except Exception as e:
        return fail(u, "The locator service is unreachable.", f"Could not reach service: {e}", 502)
    top, preds = res.get("topk_predictions_dict"), []
    for p in (top.values() if isinstance(top, dict) else [res]):
        if not isinstance(p, dict):
            continue
        gps = p.get("gps") or [p.get("ai_lat"), p.get("ai_lon")]
        try:
            lat, lon = float(gps[0]), float(gps[1])
        except (TypeError, ValueError, IndexError):
            continue
        preds.append({"city": p.get("city") or "", "province": p.get("province") or "", "country": p.get("ai_country") or "",
                      "lat": lat, "lon": lon, "confidence": p.get("ai_confidence")})
    if not preds:
        return jsonify(error="No location could be estimated for this photo."), 404
    return jsonify(predictions=preds)


def locked(u, tid):
    return CAT[tid]["tier"] == "vip" and eff_role(u) not in ("vip", "admin")


def VIP_ERR():
    return jsonify(error="This needs a VIP account.", premium=True), 403


def is_ip(q):
    try:
        return ipaddress.ip_address(q).is_global
    except ValueError:
        return False


def norm(kind, q):
    q = q.strip()
    if kind == "domain":
        q = re.sub(r"^[a-z]+://", "", q, flags=re.I).split("/")[0].split("?")[0].split("#")[0].lower()
    elif kind == "coords":
        q = re.sub(r"\s+", "", q)
    return q


def valid(kind, q):
    if kind == "domain": return bool(DOMAIN_RE.fullmatch(q))
    if kind == "ip": return is_ip(q)
    if kind == "email": return bool(EMAIL_RE.fullmatch(q))
    if kind == "user": return bool(TARGET_RE.fullmatch(q))
    if kind == "coords": return bool(COORD_RE.fullmatch(q))
    if kind == "text": return 1 <= len(q) <= 100 and "\n" not in q
    return kind == "none"


class NeedSetup(Exception):
    pass


class UserError(Exception):
    pass


def key(name):
    v = os.environ.get(name, "").strip()
    if not v:
        raise NeedSetup(f"Set {name}: export {name}=... then restart app.py")
    return v


def fetch_json(url, headers=None, timeout=15):
    """Only ever called with fixed https hosts; user input is just a quoted path or query value."""
    req = urllib.request.Request(url, headers={"User-Agent": "Radar/1.0", "Accept": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read(2_000_000).decode("utf-8", "replace"))


RR = {"A": 1, "AAAA": 28, "MX": 15, "NS": 2, "TXT": 16}


def dns(name, types=("A", "AAAA", "MX", "NS", "TXT")):
    rows = []
    for t in types:
        try:
            ans = fetch_json(f"https://cloudflare-dns.com/dns-query?name={quote(name)}&type={t}",
                             {"Accept": "application/dns-json"}).get("Answer") or []
        except Exception:
            ans = []
        rows += [[t, str(a.get("data", ""))[:200]] for a in ans if a.get("type") == RR[t]]
    return rows


def resolve(name):
    return [r[1] for r in dns(name, ("A",))]


def subdomains(q):
    j = fetch_json("https://crt.sh/?output=json&q=%25." + quote(q), timeout=30)
    names = set()
    for c in j:
        for n in str(c.get("name_value", "")).split("\n"):
            n = n.strip().lower().lstrip("*.")
            if n == q or n.endswith("." + q):
                names.add(n)
    return sorted(names)[:300]


def L(c, t, href=None):
    """One terminal line: c = ok [+], info [*], bad [-], warn [x], dim, prompt or p (plain)."""
    return {"c": c, "t": t, **({"href": href} if href else {})}


def whois_data(q):
    try:
        j = fetch_json("https://rdap.org/domain/" + quote(q), timeout=20)
        ev = {str(e.get("eventAction", "")): str(e.get("eventDate", "")) for e in j.get("events", [])}
        reg = ""
        for en in j.get("entities", []):
            if "registrar" in en.get("roles", []):
                reg = next((str(f[3]) for f in (en.get("vcardArray") or [0, []])[1] if f[0] == "fn"), reg)
        lines = [f"Domain Name: {str(j.get('ldhName', q)).upper()}"]
        for label, val in (("Registrar", reg), ("Creation Date", ev.get("registration", "")),
                           ("Registry Expiry Date", ev.get("expiration", "")), ("Updated Date", ev.get("last changed", ""))):
            if val:
                lines.append(f"{label}: {val}")
        lines += [f"Domain Status: {x}" for x in j.get("status", [])]
        lines += [f"Name Server: {str(n.get('ldhName', '')).upper()}" for n in j.get("nameservers", [])]
        lines.append("DNSSEC: " + ("signedDelegation" if (j.get("secureDNS") or {}).get("delegationSigned") else "unsigned"))
        raw = "\n".join(lines)
    except Exception:
        raw = f'No match for domain "{q.upper()}".'
    return raw, dns(q)


def h_whois(q, d):
    raw, rec = whois_data(q)
    return {"view": "whois", "domain": q, "raw": raw, "dns": rec}


def h_subs(q, d):
    names = subdomains(q)
    lines = [L("info", f"Target: {q}"), L("dim", ""), L("info", "Searching certificate logs."), L("dim", ""),
             L("info", "No IPs found."), L("info", "No emails found."), L("info", f"Hosts found: {len(names)}"),
             L("dim", "---------------------")] + [L("p", n) for n in names]
    return {"view": "term", "title": "host harvester", "lines": lines}


def surface_data(q, limit=40):
    names = subdomains(q)[:limit]
    with ThreadPoolExecutor(8) as ex:
        ips = list(ex.map(resolve, names))
    return list(zip(names, ips))


def h_surface(q, d):
    data, lines = surface_data(q), []
    for n, ips in data:
        if n != q:
            lines.append(L("p", f"{q} (FQDN) --> node --> {n} (FQDN)"))
        lines += [L("p", f"{n} (FQDN) --> a_record --> {ip} (IPAddress)") for ip in ips]
    uniq = {ip for _, ips in data for ip in ips}
    lines += [L("dim", ""), L("ok", f"The enumeration has finished: {len(data)} names, {len(uniq)} addresses")]
    return {"view": "term", "title": "surface mapper", "lines": lines}


def h_linkmap(q, d):
    nodes = [{"name": n, "ips": ips[:2]} for n, ips in surface_data(q, 12) if ips]
    return {"view": "graph", "graph": {"root": q, "nodes": nodes}}


def ip_data(q):
    out = {"ip": q, "found": True, "ports": [], "hostnames": [], "cpes": [], "tags": [], "vulns": [], "geo": None}
    try:
        j = fetch_json("https://internetdb.shodan.io/" + q)
        out.update(ports=j.get("ports", []), hostnames=j.get("hostnames", []), cpes=j.get("cpes", []),
                   tags=j.get("tags", []), vulns=j.get("vulns", []))
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        out["found"] = False
    try:
        g = fetch_json("https://ipwho.is/" + q)
        if g.get("success", True):
            c = g.get("connection") or {}
            out["geo"] = {"country": str(g.get("country", "")), "region": str(g.get("region", "")), "city": str(g.get("city", "")),
                          "org": str(c.get("org", "")), "isp": str(c.get("isp", "")), "asn": str(c.get("asn", ""))}
    except Exception:
        pass
    return out


def h_ip(q, d):
    return {"view": "host", **ip_data(q)}


def wayback_data(q):
    j = fetch_json("https://web.archive.org/cdx/search/cdx?output=json&limit=400&fl=timestamp,original,statuscode"
                   "&filter=statuscode:200&collapse=timestamp:6&url=" + quote(q), timeout=30)
    rows = j[1:] if isinstance(j, list) else []
    return [{"ts": r[0], "url": r[1], "href": f"https://web.archive.org/web/{r[0]}/{r[1]}"}
            for r in rows if len(r) >= 3 and r[0].isdigit() and len(r[0]) >= 8]


def h_wayback(q, d):
    return {"view": "wayback", "target": q, "snaps": wayback_data(q)}


def h_auto(q, d):
    def safe(f):
        try:
            return f()
        except Exception:
            return None
    with ThreadPoolExecutor(3) as ex:
        f_who, f_sub, f_wb = ex.submit(whois_data, q), ex.submit(subdomains, q), ex.submit(wayback_data, q)
        ips = resolve(q)
    raw, rec = safe(f_who.result) or ("", [])
    names, snaps = safe(f_sub.result) or [], safe(f_wb.result) or []
    ev = [("Domain Whois", [raw] if raw else []), ("Internet Name", names[:200]), ("IP Address", ips),
          ("DNS Record", [f"{t}: {v}" for t, v in rec])]
    if ips:
        i = ip_data(ips[0])
        ev += [("Open TCP Port", [f"{ips[0]}:{p}" for p in i["ports"]]), ("Software Used", i["cpes"]), ("Known Vulnerability", i["vulns"])]
        if i["geo"]:
            ev.append(("Provider / Location", [f'{i["geo"]["org"]} · {i["geo"]["city"]}, {i["geo"]["country"]}']))
    ev.append(("Archived Page", [f'{x["ts"][:4]}-{x["ts"][4:6]}-{x["ts"][6:8]}  {x["url"]}' for x in snaps[:40]]))
    return {"view": "spider", "target": q, "events": [{"type": t, "items": it} for t, it in ev if it]}


MODS = {"whois": "domain", "hostharvest": "domain", "surface": "domain", "devradar": "ip", "wayback": "domain"}
PATHS = {"whois": "recon/domains/registration", "hostharvest": "recon/domains-hosts/cert_logs", "surface": "recon/hosts/resolve_map",
         "devradar": "recon/hosts-ports/exposure", "wayback": "recon/domains/archive"}


def h_console(q, d):
    m = str(d.get("module"))
    lines = [L("prompt", f"[console][default] > modules load {PATHS[m]}"), L("prompt", f"[console][default][{m}] > options set SOURCE {q}"),
             L("p", f"SOURCE => {q}"), L("prompt", f"[console][default][{m}] > run"), L("dim", ""),
             L("p", "-" * len(q)), L("p", q.upper()), L("p", "-" * len(q))]
    if m == "whois":
        raw, rec = whois_data(q)
        items, noun = [f"Whois: {x}" for x in raw.split("\n")] + [f"{t}: {v}" for t, v in rec], "records"
    elif m == "hostharvest":
        items, noun = [f"Host: {n}" for n in subdomains(q)], "hosts"
    elif m == "surface":
        items, noun = [], "hosts"
        for n, ips in surface_data(q):
            items += [f"Host: {n}", f"Ip_Address: {', '.join(ips) or 'None'}", ""]
    elif m == "devradar":
        i = ip_data(q)
        items, noun = [f"Port: {p}" for p in i["ports"]] + [f"Vulnerability: {v}" for v in i["vulns"]], "findings"
    else:
        items, noun = [f"Snapshot: {s['ts'][:4]}-{s['ts'][4:6]}-{s['ts'][6:8]} {s['url']}" for s in wayback_data(q)], "snapshots"
    n = len([x for x in items if x and (m != "surface" or x.startswith("Host:"))])
    lines += [L("info", x) if x else L("dim", "") for x in items]
    lines += [L("dim", ""), L("p", "-------"), L("p", "SUMMARY"), L("p", "-------"), L("info", f"{n} total ({n} new) {noun} found.")]
    return {"view": "term", "title": "recon console", "lines": lines}


def h_vt(q, d):
    k = key("VT_API_KEY")
    dom = norm("domain", q)
    if is_ip(q):
        path, kind = "ip_addresses/" + q, "IP address"
    elif q.startswith(("http://", "https://")):
        path, kind = "urls/" + base64.urlsafe_b64encode(q.encode()).decode().strip("="), "URL"
    elif valid("domain", dom):
        path, kind, q = "domains/" + dom, "domain", dom
    else:
        raise UserError("Enter a domain, an IP address or a full URL.")
    a = fetch_json("https://www.virustotal.com/api/v3/" + path, {"x-apikey": k})["data"]["attributes"]
    return {"view": "vt", "target": q, "kind": kind, "stats": a.get("last_analysis_stats") or {}, "reputation": a.get("reputation", 0)}


def h_hibp(q, d):
    k = key("HIBP_KEY")
    try:
        j = fetch_json("https://haveibeenpwned.com/api/v3/breachedaccount/" + quote(q) + "?truncateResponse=false",
                       {"hibp-api-key": k, "User-Agent": "Radar"})
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        j = []
    return {"view": "hibp", "email": q, "breaches": [
        {"name": str(b.get("Title") or b.get("Name", "")), "date": str(b.get("BreachDate", "")), "classes": b.get("DataClasses", [])[:8],
         "count": b.get("PwnCount"), "domain": str(b.get("Domain", ""))} for b in j]}


def h_hunter(q, d):
    j = fetch_json("https://api.hunter.io/v2/domain-search?limit=20&domain=" + quote(q) + "&api_key=" + quote(key("HUNTER_KEY")))
    dd = j.get("data") or {}
    return {"view": "hunter", "domain": q, "org": str(dd.get("organization") or ""), "pattern": str(dd.get("pattern") or ""), "emails": [
        {"value": str(e.get("value", "")), "name": f'{e.get("first_name") or ""} {e.get("last_name") or ""}'.strip(),
         "pos": str(e.get("position") or ""), "conf": e.get("confidence") or 0, "sources": len(e.get("sources") or [])}
        for e in dd.get("emails", [])]}


def h_censys(q, d):
    auth = base64.b64encode(f'{key("CENSYS_ID")}:{key("CENSYS_SECRET")}'.encode()).decode()
    r = fetch_json("https://search.censys.io/api/v2/hosts/" + q, {"Authorization": "Basic " + auth}).get("result", {})
    svc = [{"port": s.get("port"), "name": str(s.get("service_name", "")), "proto": str(s.get("transport_protocol", ""))} for s in r.get("services", [])]
    loc, asn = r.get("location") or {}, r.get("autonomous_system") or {}
    return {"view": "host", "ip": q, "found": True, "ports": [s["port"] for s in svc], "services": svc, "hostnames": [], "cpes": [], "tags": [], "vulns": [],
            "geo": {"country": str(loc.get("country", "")), "region": "", "city": str(loc.get("city", "")), "org": str(asn.get("name", "")), "isp": "", "asn": str(asn.get("asn", ""))}}


def h_built(q, d):
    j = fetch_json("https://api.builtwith.com/v21/api.json?KEY=" + quote(key("BUILTWITH_KEY")) + "&LOOKUP=" + quote(q))
    groups = {}
    for res in j.get("Results", []):
        for p in (res.get("Result") or {}).get("Paths", []):
            for t in p.get("Technologies", []):
                groups.setdefault(t.get("Tag") or "Other", set()).add(str(t.get("Name", "")))
    return {"view": "tech", "domain": q, "groups": {k: sorted(v) for k, v in groups.items()}}


def cli(cmd, cwd=None):
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=200, cwd=cwd)  # list args, no shell
    return re.sub(r"\x1b\[[0-9;]*m", "", (p.stdout or "") + (p.stderr or ""))


def h_sherlock(q, d):
    if shutil.which("sherlock"):
        exe = [shutil.which("sherlock")]
    elif importlib.util.find_spec("sherlock_project"):
        exe = [sys.executable, "-m", "sherlock_project"]
    else:
        raise NeedSetup(f"Install it: {sys.executable} -m pip install sherlock-project")
    with tempfile.TemporaryDirectory() as tmp:
        out = cli(exe + ["--print-found", "--no-color", "--timeout", "10", q], cwd=tmp)
    found = re.findall(r"^\[\+\]\s+(.+?):\s+(https?://\S+)", out, re.M)
    lines = [L("info", f"Checking username {q} on:"), L("dim", "")] + [L("ok", f"{n}: {u}", u) for n, u in found]
    return {"view": "term", "title": "social hunter", "lines": lines + [L("dim", ""), L("info", f"Search completed with {len(found)} results")]}


def h_holehe(q, d):
    exe = shutil.which("holehe")
    if not exe:
        raise NeedSetup("Install it: pip install holehe")
    out = cli([exe, "--only-used", "--no-color", q])
    sites = [x for x in re.findall(r"^\[\+\]\s+(\S+)", out, re.M) if not x.lower().startswith("email")]
    lines = [L("p", "[+] Email used, [-] Email not used, [x] Rate limit"), L("dim", "*********************"), L("p", "   " + q), L("dim", "*********************")]
    return {"view": "term", "title": "email footprint", "lines": lines + [L("ok", x) for x in sites] + [L("dim", ""), L("p", f"{len(sites)} services have an account for this address")]}


HANDLERS = {"whois": h_whois, "wayback": h_wayback, "hostharvest": h_subs, "surface": h_surface, "linkmap": h_linkmap,
            "autorecon": h_auto, "devradar": h_ip, "assetscan": h_censys, "techprofile": h_built, "threat": h_vt,
            "socialhunt": h_sherlock, "emailprint": h_holehe, "breach": h_hibp, "mailfinder": h_hunter,
            "console": h_console}


@app.post("/api/tool/<tid>")
@need()
def run_tool(u, tid):
    t, handler = CAT.get(tid), HANDLERS.get(tid)
    if not t or not handler:
        return jsonify(error="Unknown tool."), 404
    if locked(u, tid):
        return VIP_ERR()
    d = body()
    kind = t["in"]
    if tid == "console":
        mod = MODS.get(str(d.get("module")))
        if not mod:
            return jsonify(error="Pick a module."), 400
        kind = mod
    q = norm(kind, str(d.get("q", "")))
    if not valid(kind, q):
        return jsonify(error="That input isn’t valid for this tool."), 400
    if too_many(f"t|{u['uid']}", 40, 60):
        return jsonify(error="Slow down a little and try again in a minute."), 429
    note(f"t|{u['uid']}")
    try:
        res = handler(q, d)
    except UserError as e:
        return jsonify(error=str(e)), 400
    except NeedSetup as e:
        return fail(u, "This tool isn’t set up on the server yet.", str(e), 503)
    except Exception as e:
        return fail(u, "The lookup failed. Try again later.", f"{tid}: {e}", 502)
    return jsonify(res if isinstance(res, dict) else {"sections": res})


GO = {"atlas": "https://osintframework.com/", "contact": "https://epieos.com/", "namesweep": "https://whatsmyname.app/?q={q}",
      "posts": "https://x.com/search?q={q}", "mentions": "https://www.social-searcher.com/social-buzz/?q={q}",
      "profile": "https://www.instagram.com/{q}/", "toolkit": "https://inteltechniques.com/tools/",
      "satellite": "https://www.google.com/maps/@{q},18z/data=!3m1!1e3", "imagehunt": "https://yandex.com/images/",
      "imageorigin": "https://tineye.com/", "face": "https://pimeyes.com/", "leaks": "https://intelx.io/?s={q}"}


@app.get("/go/<tid>")
@need()
def go(u, tid):
    t, tpl = CAT.get(tid), GO.get(tid)
    if not t or not tpl:
        return "Not found", 404
    if locked(u, tid):
        return VIP_ERR()
    if "{q}" in tpl:
        q = norm(t["in"], request.args.get("q") or "")
        if not valid(t["in"], q):
            return "Bad input", 400
        tpl = tpl.replace("{q}", quote(q, safe=","))
    return redirect(tpl, 302)


init_db()
if __name__ == "__main__":
    if not maigret_installed():
        print(f"\n[!] Trace engine missing. Fix: {sys.executable} -m pip install maigret\n")
    print("Open http://127.0.0.1:5000 in your browser\n")
    app.run(host="127.0.0.1", port=5000)
