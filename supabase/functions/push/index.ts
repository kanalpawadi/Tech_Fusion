// Supabase Edge Function "push": sends phone / computer notifications (Web Push) for Tech Fusion.
//   { action: 'key' }                                 any logged-in user: the public key needed to turn notifications on
//   { action: 'test' }                                admins: a test to their own devices
//   { action: 'project', request_id, kind }           admins: one project's student (the text comes from the database)
//   { action: 'broadcast', title, body, url }         admins: everyone who turned notifications on
// No packages and no secrets to type in: the key pair is made on first use and kept in public.push_config,
// which only this function can read. Needs section 18 of supabase/schema.sql.
// Deploy: npx supabase functions deploy push --remote=<project ref> --use-api --no-verify-jwt
// (--no-verify-jwt because the function checks the login itself, with the database's own rules.)

declare const Deno: any;

const URL_ = Deno.env.get('SUPABASE_URL');
function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { return String(Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))[0] || ''); } catch { return ''; }
}
const SERVICE = serviceKey();
const CONTACT = 'mailto:techfusionteamwork@gmail.com'; // push services ask for a contact address

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Fail extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

// ── Database (REST, as the service role) ──
async function db(path: string, init: any = {}) {
  const headers: Record<string, string> = { apikey: SERVICE, 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (SERVICE.startsWith('ey')) headers.Authorization = `Bearer ${SERVICE}`;
  const res = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers });
  const text = await res.text();
  if (!res.ok) { console.error('db', path.split('?')[0], res.status, text); throw new Fail(500, 'The database refused this. Has section 18 of schema.sql been run?'); }
  return text ? JSON.parse(text) : null;
}

// ── Small helpers ──
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// ── Web Push encryption (RFC 8291, aes128gcm) ──
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}
export async function encrypt(sub: { p256dh: string; auth: string }, text: string, fixed?: { keys: any; salt: Uint8Array }) {
  const keys: any = fixed ? fixed.keys : await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const salt = fixed ? fixed.salt : crypto.getRandomValues(new Uint8Array(16));
  const theirs = unb64u(sub.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const theirKey = await crypto.subtle.importKey('raw', theirs, ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey }, keys.privateKey, 256));
  const ikm = await hkdf(unb64u(sub.auth), shared, join(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed); // record size 4096
}

// ── Our key pair (VAPID), made once ──
type Keys = { publicKey: string; sign: any };
let cached: Promise<Keys> | null = null;
async function loadKeys(): Promise<Keys> {
  const read = () => db('push_config?id=eq.1&select=public_key,private_jwk');
  let rows = await read();
  if (!rows.length) {
    const pair: any = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    await db('push_config?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates' }, // if two calls race, the first key wins
      body: JSON.stringify({ id: 1, public_key: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), private_jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) }),
    });
    rows = await read();
  }
  const sign = await crypto.subtle.importKey('jwk', rows[0].private_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { publicKey: rows[0].public_key, sign };
}
const keys = () => cached || (cached = loadKeys().catch((err) => { cached = null; throw err; }));

async function vapid(origin: string) {
  const k = await keys();
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.sign, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${k.publicKey}`;
}

// Only the browsers' own push services: a made-up address can't be used to make this function call other websites.
const PUSH_HOSTS = /(^|\.)(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
export function pushOrigin(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.test(u.hostname) ? u.origin : '';
  } catch { return ''; }
}

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
type Note = { title: string; body: string; url: string; tag?: string };
async function sendAll(subs: Sub[], note: Note, urgency: 'high' | 'normal') {
  const text = JSON.stringify(note);
  const auths = new Map<string, Promise<string>>();
  const gone: string[] = [];
  const reached = new Set<string>();
  let delivered = 0;
  let next = 0;
  const worker = async () => {
    while (next < subs.length) {
      const s = subs[next++];
      try {
        const origin = pushOrigin(s.endpoint);
        if (!origin) { gone.push(s.id); continue; }
        if (!auths.has(origin)) auths.set(origin, vapid(origin));
        const res = await fetch(s.endpoint, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
          headers: { Authorization: await auths.get(origin)!, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: urgency },
          body: await encrypt(s, text),
        });
        await res.body?.cancel();
        if (res.ok) { delivered += 1; reached.add(s.user_id); }
        else if (res.status === 404 || res.status === 410) gone.push(s.id); // turned off or uninstalled
        else console.error('push service', origin, res.status);
      } catch (err) { console.error('push failed', String(err)); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(30, subs.length) }, worker));
  for (let i = 0; i < gone.length; i += 100) {
    await db(`push_subscriptions?id=in.(${gone.slice(i, i + 100).join(',')})`, { method: 'DELETE' }).catch(() => {});
  }
  return { devices: subs.length, delivered, people: reached.size, removed: gone.length };
}

const SUB_COLS = 'select=id,user_id,endpoint,p256dh,auth';
async function allSubs(): Promise<Sub[]> {
  const out: Sub[] = [];
  for (;;) { // the database returns at most 1000 rows at a time
    const page = await db(`push_subscriptions?${SUB_COLS}&order=id&limit=1000&offset=${out.length}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
const subsOf = (userId: string): Promise<Sub[]> => db(`push_subscriptions?${SUB_COLS}&user_id=eq.${userId}`);

// ── What a project notification says ──
const rupees = (n: unknown) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
async function projectNote(id: string, kind: string): Promise<{ student: string; note: Note }> {
  const [r] = await db(`project_requests?id=eq.${id}&select=id,student_id,project_title,status,quoted_price,final_price`);
  if (!r) throw new Fail(404, 'Project not found.');
  const steps: Record<string, [string, string, string]> = { // kind: [status it must have, title, where it opens]
    approve: ['approved', '✅ Your project is approved', 'card'],
    quote: ['quoted', '💰 Your quotation is ready', 'money'],
    finalize: ['finalized', '📌 Booked! Your project is finalized', 'money'],
    start: ['in_progress', '🛠️ Work has started on your project', 'card'],
    complete: ['completed', '🎉 Your project is completed', 'card'],
    reject: ['rejected', 'An update on your project', 'card'],
  };
  let title = '';
  let to = 'card';
  if (Object.hasOwn(steps, kind)) {
    const [status, t, where] = steps[kind];
    if (r.status !== status) throw new Fail(409, 'The project is not at that step.');
    title = t; to = where;
    const price = r.final_price ?? r.quoted_price;
    if (kind === 'quote' && price != null) title += `: ${rupees(price)}`;
  } else if (kind === 'payment') {
    const [p] = await db(`payments?request_id=eq.${id}&select=amount&order=created_at.desc&limit=1`);
    if (!p) throw new Fail(409, 'No payment recorded.');
    title = `₹ Payment received: ${rupees(p.amount)}`; to = 'money';
  } else if (kind === 'message') {
    title = '💬 New message from Tech Fusion'; to = 'chat'; // the text stays off the lock screen
  } else if (kind === 'files') {
    title = '📦 Files shared with you'; to = 'files';
  } else throw new Fail(400, 'Unknown update.');
  return { student: r.student_id, note: { title, body: r.project_title, url: `/dashboard.html?project=${id}&to=${to}`, tag: `${id}-${to}` } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGES = ['/', '/dashboard.html', '/dashboard.html?new=1'];

export async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new Fail(405, 'Use POST.');
    // Who is asking? The login is checked by Supabase Auth, the role by the same database function the website uses.
    const auth = req.headers.get('authorization') || '';
    const headers = { apikey: req.headers.get('apikey') || Deno.env.get('SUPABASE_ANON_KEY') || '', Authorization: auth, 'Content-Type': 'application/json' };
    const who = await fetch(`${URL_}/auth/v1/user`, { headers });
    if (!who.ok) { await who.body?.cancel(); throw new Fail(401, 'JWT expired'); } // the website renews the login and tries once more
    const user = await who.json();
    const input = await req.json().catch(() => ({}));

    if (input.action === 'key') return json({ publicKey: (await keys()).publicKey });

    const roleRes = await fetch(`${URL_}/rest/v1/rpc/my_role`, { method: 'POST', headers, body: '{}' });
    const role = roleRes.ok ? await roleRes.json() : '';
    if (role !== 'admin' && role !== 'superadmin') throw new Fail(403, 'Only admins can send notifications.');

    if (input.action === 'test') {
      const subs = await subsOf(user.id);
      if (!subs.length) throw new Fail(409, 'Turn on notifications on this device first.');
      return json(await sendAll(subs, { title: '🔔 Test from Tech Fusion', body: 'Notifications work on this device.', url: '/admin.html?view=notify', tag: 'test' }, 'high'));
    }

    if (input.action === 'project') {
      if (!UUID.test(String(input.request_id))) throw new Fail(400, 'Unknown project.');
      const { student, note } = await projectNote(input.request_id, String(input.kind));
      return json(await sendAll(student ? await subsOf(student) : [], note, 'high'));
    }

    if (input.action === 'broadcast') {
      const title = String(input.title || '').trim();
      const body = String(input.body || '').trim();
      const url = PAGES.includes(input.url) ? input.url : '/';
      if (title.length < 3 || title.length > 60) throw new Fail(400, 'The title needs 3 to 60 characters.');
      if (body.length < 3 || body.length > 180) throw new Fail(400, 'The message needs 3 to 180 characters.');
      const since = new Date(Date.now() - 10 * 60000).toISOString();
      const recent = await db(`push_broadcasts?select=title,body&sent_at=gte.${since}`);
      if (recent.some((x: Note) => x.title === title && x.body === body)) throw new Fail(409, 'This exact message was already sent in the last 10 minutes.');
      const subs = await allSubs();
      if (!subs.length) throw new Fail(409, 'Nobody has turned on notifications yet.');
      const [row] = await db('push_broadcasts', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ title, body, url, sent_by: role === 'superadmin' ? 'Superadmin' : user.email, devices: subs.length }),
      });
      const res = await sendAll(subs, { title, body, url, tag: `news-${row.id}` }, 'normal');
      await db(`push_broadcasts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ delivered: res.delivered, people: res.people }) }).catch(() => {});
      return json(res);
    }
    throw new Fail(400, 'Unknown action.');
  } catch (err) {
    if (err instanceof Fail) return json({ message: err.message }, err.status);
    console.error(err);
    return json({ message: 'Something went wrong while sending. Please try again.' }, 500);
  }
}

Deno.serve(handler);
