"""Static checks for the Tech Fusion site: assets, anchors, links, accessibility basics.

Run from the project root:  python tests/static_check.py
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
CSS = (ROOT / "styles.css").read_text(encoding="utf-8")
JS = (ROOT / "script.js").read_text(encoding="utf-8")

results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))


class Collector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.stack = []
        self.errors = []
        self.void = {"meta", "link", "img", "input", "br", "hr", "source", "path", "rect", "circle"}

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))
        if tag not in self.void:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def handle_endtag(self, tag):
        if tag in self.void:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        else:
            self.errors.append(f"unexpected </{tag}> (open: {self.stack[-3:]})")


p = Collector()
p.feed(HTML)
tags = p.tags

# 1. Well-formed HTML
check("HTML tags balanced", not p.errors and not p.stack, "; ".join(p.errors[:5]) or str(p.stack))

# 2. Head basics
check("<title> present", "<title>" in HTML)
check("meta viewport present", any(t == "meta" and a.get("name") == "viewport" for t, a in tags))
check("meta description present", any(t == "meta" and a.get("name") == "description" for t, a in tags))
check("html lang set", re.search(r"<html[^>]+lang=", HTML) is not None)

# 3. Unique ids
ids = [a["id"] for _, a in tags if "id" in a]
dupes = {i for i in ids if ids.count(i) > 1}
check("ids are unique", not dupes, str(dupes))

# 4. In-page anchors resolve
anchors = {a["href"][1:] for t, a in tags if t == "a" and a.get("href", "").startswith("#")}
missing = [x for x in anchors if x and x not in ids]
check("all #anchor links resolve", not missing, str(missing))

# 5. Local files exist (img src, css, js, inline background urls)
local = [a.get("src") or a.get("href") for t, a in tags if t in ("img", "script", "link")]
local += re.findall(r"url\('([^']+)'\)", HTML)
local = [x.split("?")[0] for x in local if x and not x.startswith(("http", "data:", "//"))]
missing_files = [x for x in local if not (ROOT / x).exists()]
check(f"local assets exist ({len(local)} refs)", not missing_files, str(missing_files))

# 6. Images have alt text (lightbox img is filled by JS)
imgs = [a for t, a in tags if t == "img"]
no_alt = [a.get("src") for a in imgs if "alt" not in a]
empty_alt = [a.get("src") for a in imgs if a.get("alt") == "" and a.get("src")]
check(f"images have alt ({len(imgs)} imgs)", not no_alt and not empty_alt, str(no_alt + empty_alt))

# 7. External links opened in new tab carry rel=noopener
blank = [a for t, a in tags if t == "a" and a.get("target") == "_blank"]
bad_rel = [a["href"] for a in blank if "noopener" not in a.get("rel", "")]
check(f"target=_blank links use noopener ({len(blank)})", not bad_rel, str(bad_rel))

# 8. Phone / WhatsApp numbers consistent
tels = {a["href"] for t, a in tags if t == "a" and a.get("href", "").startswith("tel:")}
check("tel links are valid +91 numbers", all(re.fullmatch(r"tel:\+91\d{10}", x) for x in tels), str(tels))
was = re.findall(r"wa\.me/(\d+)", HTML + JS)
check("all WhatsApp links use 919689633915", was and set(was) == {"919689633915"}, str(set(was)))

# 9. Buttons / icon-only links have accessible names
icon_links = [a for t, a in tags if t in ("a", "button") and "aria-label" in a]
check("icon-only controls have aria-label", len(icon_links) >= 3, f"{len(icon_links)} found")

# 10. Form fields are labelled and required name present
forms = {m.group(1): HTML[m.start():HTML.find('</form>', m.start())] for m in re.finditer(r'<form[^>]*id="([^"]+)"', HTML)}
check("1 form on the home page (enquiry); registering needs login", set(forms) == {"enquiry"}, str(list(forms)))
for fid, form in forms.items():
    fields = re.findall(r"<(input|select|textarea)\b", form)
    labels = form.count("<label")
    check(f"#{fid}: every field has a label", len(fields) == labels, f"{len(fields)} fields, {labels} labels")
check("enquiry: name field is required", re.search(r'name="name"\s+required', forms.get("enquiry", "")) is not None)
check("register: log-in button -> login.html?next=register", 'href="login.html?next=register"' in HTML)
check("register: sign-up button -> sign-up then register", 'href="login.html?mode=signup&amp;next=register"' in HTML)
DASH = (ROOT / "dashboard.html").read_text(encoding="utf-8")
dash_form = DASH[DASH.find('id="new-form"'):DASH.find("</form>", DASH.find('id="new-form"'))]
for field in ["project_title", "project_type", "description", "student_name", "phone", "college"]:
    check(f"dashboard register form: {field} is required", re.search(rf'name="{field}"[^>]*\brequired', dash_form) is not None)

# Browsers compile pattern="" with the /v flag, where an unescaped "-" next to a class like [\s-] is a syntax error.
bad_patterns = [p for p in re.findall(r'pattern="([^"]*)"', HTML) if re.search(r"\[[^\]]*(\\[sdw]-|-\\[sdw])", p)]
check("input patterns are valid in modern browsers", not bad_patterns, str(bad_patterns))

check("dashboard register form: type is Mini or Mega only", re.findall(r'name="project_type" value="([^"]+)"', dash_form) == ["Mini project", "Mega project"])

# 10b. Invoice page and shared script
INV = (ROOT / "invoice.html").read_text(encoding="utf-8")
INVJS = (ROOT / "invoice.js").read_text(encoding="utf-8")
check("invoice.html loads invoice.js", 'src="invoice.js' in INV)
check("dashboard.html loads invoice.js before dashboard.js", 'src="invoice.js' in DASH and DASH.find('src="invoice.js') < DASH.find('src="dashboard.js'))
render = INVJS[INVJS.find("function renderBody"):INVJS.find("function renderDocument")]
unescaped = re.findall(r"\$\{(b\.[\w.]+)\}", render)
check(f"invoice escapes every booking value ({render.count('esc(b.')} escaped)", not unescaped and render.count("esc(b.") >= 6, str(unescaped))
check("invoice page is not indexed by search engines", 'name="robots" content="noindex"' in INV)

check("contact shows business email", 'href="mailto:techfusionteamwork@gmail.com"' in HTML)
PORTAL = (ROOT / "portal.js").read_text(encoding="utf-8")
SQL = (ROOT / "supabase" / "schema.sql").read_text(encoding="utf-8")
ADMINJS = (ROOT / "admin.js").read_text(encoding="utf-8")
check("backup email service configured (Web3Forms)", "api.web3forms.com/submit" in PORTAL and "access_key" in PORTAL)
check("emails go to business address with a copy to the student", "formsubmit.co/ajax/${BUSINESS_EMAIL}" in PORTAL and "_autoresponse" in PORTAL and "BUSINESS_EMAIL = 'techfusionteamwork@gmail.com'" in PORTAL)
check("WhatsApp uses the office number", "WHATSAPP = '919689633915'" in PORTAL)
check("admin: new messages live in the bell, not a filter chip", "TFUI.bell(" in ADMINJS and "'unread', '" not in ADMINJS)
check("portal pages load ui.js before portal.js", all((ROOT / f).read_text(encoding="utf-8").find('src="ui.js') != -1 and (ROOT / f).read_text(encoding="utf-8").find('src="ui.js') < (ROOT / f).read_text(encoding="utf-8").find('src="portal.js') for f in ["admin.html", "dashboard.html", "login.html"]))
check("no browser confirm/alert dialogs in admin or My Projects", "window.confirm" not in ADMINJS and "window.alert" not in ADMINJS and "window.confirm" not in (ROOT / "dashboard.js").read_text(encoding="utf-8"))
check("build copies ui.js", "ui.js" in (ROOT / "build.sh").read_text(encoding="utf-8"))
check("admin: superadmin shown as 'Tech Fusion' to the admin", "return 'Tech Fusion';" in ADMINJS)
check("SQL: only the superadmin can list or add team members", "Only the superadmin can see the team." in SQL and "Only the superadmin can add team members." in SQL)
check("SQL: records name the superadmin as 'Superadmin', not the email", "create or replace function public.actor_label()" in SQL)
INVPAGE = (ROOT / "invoice-page.js").read_text(encoding="utf-8")
check("invoice live mode needs login (?ref=)", "get('ref')" in INVPAGE and "TF.getUser()" in INVPAGE)
check("documents: booking, quotation, receipt, final bill", all(t in INVJS for t in ["BOOKING CONFIRMATION", "QUOTATION", "PAYMENT RECEIPT", "FINAL BILL"]))
check("invoice has seal and logo", "sealSvg(" in INVJS and "OFFICIAL" in INVJS)
for t in ["payments", "project_media", "reviews", "request_events", "chat_messages"]:
    check(f"schema has table {t}", f"create table if not exists public.{t}" in SQL)
check("only admins record payments", "payments: admins add" in SQL and "for insert with check (public.is_admin())" in " ".join(SQL.split()))
check("admin panel records payments and sends quotations", "id=\"pay-form\"" in ADMINJS and 'data-action="quote"' in ADMINJS)
check("chat: students write only on their own projects, admins as Tech Fusion", "chat: student or admin writes" in SQL and "(from_admin and public.is_admin())" in SQL)
check("chat: messages cannot be edited (no update policy)", "on public.chat_messages for update" not in SQL)
check("chat: live updates enabled", "alter publication supabase_realtime add table public.chat_messages" in SQL)
DASHJS = (ROOT / "dashboard.js").read_text(encoding="utf-8")
REVJS = (ROOT / "reviews.js").read_text(encoding="utf-8")
check("home reviews: section hidden until reviews load", re.search(r'<section[^>]+id="student-reviews"[^>]*hidden', HTML) is not None)
check("home reviews: only through public_reviews() (rating 4+, opted in)", "rpc/public_reviews" in REVJS and "v.show_on_site" in SQL and "v.rating >= 4" in SQL and "grant execute on function public.public_reviews(int) to anon" in SQL)
check("home reviews: text is escaped", "esc(r.feedback)" in REVJS and "esc(r.first_name" in REVJS)
check("files: private bucket", "'project-files', 'project-files', false" in SQL)
check("files: download only when paid in full (or admin)", "can_download_file_path" in SQL and "sum(p.amount)" in SQL.split("can_download_files")[1][:900])
check("files: students see a lock until paid", "Files unlock" in DASHJS)
check("files: short-lived signed download links", "createSignedUrl(f.path, 120" in PORTAL)
check("UPI: shown only when a UPI ID is set", "TF_PAYMENT" in DASHJS and "upiId" in (ROOT / "supabase-config.js").read_text(encoding="utf-8"))
check("CSV export guards against formula injection", "=+\-@" in ADMINJS or "/^[=+\-@]/" in ADMINJS)
check("summary tab is superadmin-only", "summary" in ADMINJS and "isSuper" in ADMINJS)
check("build copies reviews.js", "reviews.js" in (ROOT / "build.sh").read_text(encoding="utf-8"))
check("chat on My Projects and in admin panel", "TF.chatHtml(" in (ROOT / "dashboard.js").read_text(encoding="utf-8") and "TF.chatHtml(" in ADMINJS)
check("chat escapes messages", "esc(m.body)" in PORTAL)

check("documents: PPT / PDF upload in the register form, below the photos", 'name="docs"' in (ROOT / "dashboard.html").read_text(encoding="utf-8").split('name="photos"')[-1])
check("documents: database accepts only PPT / PDF, up to 5", "kind = 'document'" in SQL and "(pdf|ppt|pptx)$" in SQL and "when 'document' then 5" in SQL)
check("documents: file content checked, not just the name", "docProblem" in PORTAL and "%PDF" in PORTAL)

check("login: an expired token is renewed and the request sent again", "global: { fetch: fetchWithRenew }" in PORTAL and "sb.auth.refreshSession()" in PORTAL)

PUSHFN = (ROOT / "supabase" / "functions" / "push" / "index.ts").read_text(encoding="utf-8")
check("notifications: pages load push.js after portal.js", all(0 < (ROOT / f).read_text(encoding="utf-8").find('src="portal.js') < (ROOT / f).read_text(encoding="utf-8").find('src="push.js') for f in ["admin.html", "dashboard.html"]))
check("notifications: build copies push.js and sw.js, CSP allows the worker", all(w in (ROOT / "build.sh").read_text(encoding="utf-8") for w in ["push.js", "sw.js"]) and "worker-src 'self'" in (ROOT / "_headers").read_text(encoding="utf-8"))
check("notifications: device addresses and our key are closed to the website", "revoke all on public.push_config, public.push_subscriptions, public.push_broadcasts from anon, authenticated" in SQL)
check("notifications: only admins can send", "role !== 'admin' && role !== 'superadmin'" in PUSHFN)
check("notifications: logging out removes the device", "TFPush.forget()" in PORTAL)

# 10c. Projects section
cards = re.findall(r'<article class="project" data-cat="([^"]+)"', HTML)
check("16 project cards", len(cards) == 16, len(cards))
for removed in ["RV Fitness", "Rising Sun", "Sunbeam"]:
    check(f"removed project not shown: {removed}", removed not in HTML)
filters = set(re.findall(r'data-filter="([^"]+)"', HTML)) - {"all"}
used = {c for cat in cards for c in cat.split()}
check("every project category has a filter button", used <= filters, str(used - filters))
check("every filter button has projects", filters <= used, str(filters - used))

# 11. JS references elements that exist
for sel in re.findall(r"getElementById\('([^']+)'\)", JS):
    check(f"JS #{sel} exists in HTML", sel in ids)
for sel in re.findall(r"querySelector(?:All)?\('([^']+)'\)", JS):
    first = re.split(r"[\[:]", sel.split(",")[0].strip().split()[0])[0]
    if first.startswith("."):
        check(f"JS selector {first} exists", f'class="{first[1:]}' in HTML or f' {first[1:]}"' in HTML or f' {first[1:]} ' in HTML)

# 12. CSS classes used in HTML are defined (catch typos)
html_classes = set()
for _, a in tags:
    html_classes.update(a.get("class", "").split())
undefined = sorted(c for c in html_classes if not re.search(r"\." + re.escape(c) + r"\b", CSS))
check("all HTML classes styled in CSS", not undefined, str(undefined))

# 13. Image weight
used_imgs = {x for x in local if x.endswith(".jpg")}
heavy = [(x, (ROOT / x).stat().st_size // 1024) for x in used_imgs if (ROOT / x).stat().st_size > 300_000]
check(f"no page image over 300 KB ({len(used_imgs)} checked)", not heavy, str(heavy))
total_kb = sum((ROOT / x).stat().st_size for x in used_imgs) // 1024
check(f"total image weight under 2 MB ({total_kb} KB)", total_kb < 2048)

# Security: no inline scripts or inline event handlers (the Content-Security-Policy blocks them), CDN scripts pinned with integrity
import re as _re
for _f in sorted(ROOT.glob("*.html")):
    _h = _f.read_text(encoding="utf-8")
    check(f"{_f.name}: no inline <script>", not _re.search(r"<script(?![^>]*\ssrc=)(?![^>]*application/ld\+json)[^>]*>", _h))
    check(f"{_f.name}: no inline on*= handlers", not _re.search(r"\son(click|load|error|submit|change|input)=", _h))
    for _src in _re.findall(r'<script src="(https://[^"]+)"[^>]*>', _h):
        _tag = _re.search(r'<script src="' + _re.escape(_src) + r'"[^>]*>', _h).group(0)
        check(f"{_f.name}: integrity on {_src.split('/npm/')[-1]}", "integrity=" in _tag and "crossorigin" in _tag)
_hdr = (ROOT / "_headers").read_text(encoding="utf-8")
check("headers: Content-Security-Policy without unsafe-inline scripts", "Content-Security-Policy:" in _hdr and "script-src 'self' https://cdn.jsdelivr.net;" in _hdr)
check("headers: HSTS and Permissions-Policy", "Strict-Transport-Security" in _hdr and "Permissions-Policy" in _hdr)
check("SQL: logged-out visitors can call only public_reviews()", "revoke execute on function %s from public, anon" in SQL)

# Google: every page in the sitemap exists, is indexable and names itself as the canonical address
_map = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
for _u in _re.findall(r"<loc>([^<]+)</loc>", _map):
    _p = _u.split(".workers.dev/")[-1]
    _h = (ROOT / f"{_p or 'index'}.html").read_text(encoding="utf-8")
    check(f"sitemap /{_p}: canonical and indexable", f'rel="canonical" href="{_u}"' in _h and 'content="noindex' not in _h)
check("robots.txt points to the sitemap", "/sitemap.xml" in (ROOT / "robots.txt").read_text(encoding="utf-8"))

passed = sum(ok for _, ok, _ in results)
for name, ok, detail in results:
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + ("" if ok else f"  -> {detail}"))

print(f"\n{passed}/{len(results)} passed")
sys.exit(0 if passed == len(results) else 1)
