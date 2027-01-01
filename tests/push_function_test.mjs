// Tests supabase/functions/push without the internet: node tests/push_function_test.mjs
// A fake Supabase and fake push services stand in; the encryption is checked against the example in RFC 8291.
import assert from 'node:assert/strict';

const U = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const db = { push_config: [], push_subscriptions: [], push_broadcasts: [], payments: [{ amount: 3000 }],
  project_requests: [{ id: '11111111-1111-4111-8111-111111111111', student_id: 'stu', project_title: 'Smart helmet', status: 'quoted', quoted_price: 12500, final_price: null }] };
const sent = [];
const R = (b, status = 200) => new Response(b === null ? null : JSON.stringify(b), { status });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const h = new Headers(init.headers);
  if (u.host !== 'db.test') { sent.push({ url, h, body: init.body }); return new Response(null, { status: u.pathname.includes('gone') ? 410 : 201 }); }
  const token = (h.get('authorization') || '').replace('Bearer ', '');
  if (u.pathname === '/auth/v1/user') return ['stu', 'adm', 'sup'].includes(token) ? R({ id: token, email: `${token}@x.in` }) : R({}, 403);
  if (u.pathname === '/rest/v1/rpc/my_role') return R({ stu: 'student', adm: 'admin', sup: 'superadmin' }[token]);
  assert.equal(token, 'eyservice', 'tables are only read with the service key');
  const t = u.pathname.split('/').pop();
  if (init.method === 'POST') { const row = { id: `id${db[t].length}`, sent_at: new Date().toISOString(), ...JSON.parse(init.body) }; db[t].push(row); return R([row], 201); }
  if (init.method === 'PATCH') { Object.assign(db[t].at(-1), JSON.parse(init.body)); return R(null, 204); }
  if (init.method === 'DELETE') { const ids = u.searchParams.get('id').slice(4, -1).split(','); db[t] = db[t].filter((x) => !ids.includes(x.id)); return R(null, 204); }
  let rows = db[t];
  for (const k of ['user_id', 'id']) { const q = u.searchParams.get(k); if (q && t !== 'push_config') rows = rows.filter((x) => `eq.${x[k]}` === q); }
  return R(rows.slice(Number(u.searchParams.get('offset') || 0)));
};
let served;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'eyservice' }[k]) }, serve: (h) => { served = h; } };
console.error = () => {};
const { encrypt, pushOrigin } = await import('../supabase/functions/push/index.ts');
const call = async (token, body) => { const r = await served(new Request('https://f.test', { method: 'POST', headers: { authorization: `Bearer ${token}`, apikey: 'a' }, body: JSON.stringify(body) })); return [r.status, await r.json()]; };
let n = 0;
const ok = (name, v) => { assert.ok(v, name); n += 1; console.log('PASS ', name); };

// 1. RFC 8291, section 5: same keys and salt must give exactly the published message.
const pub = U('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const jwk = { kty: 'EC', crv: 'P-256', x: Buffer.from(pub.slice(1, 33)).toString('base64url'), y: Buffer.from(pub.slice(33)).toString('base64url') };
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const fixed = { salt: U('DGv6ra1nlYgDCS1FRnbzlw'), keys: {
  publicKey: await crypto.subtle.importKey('jwk', jwk, EC, true, []),
  privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, EC, true, ['deriveBits']) } };
const ua = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
ok('encryption matches the RFC 8291 example', Buffer.from(await encrypt(ua, 'When I grow up, I want to be a watermelon', fixed)).toString('base64url')
  === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');

// 2. Who may do what
ok('logged out: refused', (await call('nobody', { action: 'key' }))[0] === 401);
ok('student cannot send to everyone', (await call('stu', { action: 'broadcast', title: 'Hello', body: 'Hello all' }))[0] === 403);
ok('student cannot send project updates', (await call('stu', { action: 'project', request_id: db.project_requests[0].id, kind: 'quote' }))[0] === 403);
const [, k1] = await call('stu', { action: 'key' });
ok('student gets the public key only', U(k1.publicKey).length === 65 && Object.keys(k1).length === 1);
ok('the key is made once and kept', (await call('adm', { action: 'key' }))[1].publicKey === k1.publicKey && db.push_config.length === 1);

// 3. Sending
ok('nobody signed up: says so, records nothing', (await call('adm', { action: 'broadcast', title: 'Hello', body: 'Hello all' }))[0] === 409 && !db.push_broadcasts.length);
const sub = (id, user_id, endpoint) => ({ id, user_id, endpoint, ...ua });
db.push_subscriptions = [sub('a', 'stu', 'https://fcm.googleapis.com/fcm/send/1'), sub('b', 'stu', 'https://web.push.apple.com/2'), sub('c', 'two', 'https://fcm.googleapis.com/gone/3'), sub('d', 'two', 'https://evil.example/4')];
const [st, res] = await call('adm', { action: 'broadcast', title: 'Happy New Year 🎉', body: 'From Team Tech Fusion', url: 'https://evil.example/' });
ok('everyone: counts delivered, people and removed', st === 200 && res.delivered === 2 && res.people === 1 && res.removed === 2);
ok('only real push services are called', sent.length === 3 && sent.every((x) => !x.url.includes('evil')));
ok('dead and fake addresses are deleted', db.push_subscriptions.map((x) => x.id).join() === 'a,b');
ok('message is recorded, unknown link replaced by the home page', db.push_broadcasts[0].delivered === 2 && db.push_broadcasts[0].url === '/' && db.push_broadcasts[0].sent_by === 'adm@x.in');
ok('the same message twice is refused', (await call('sup', { action: 'broadcast', title: 'Happy New Year 🎉', body: 'From Team Tech Fusion' }))[0] === 409);
await call('sup', { action: 'broadcast', title: 'Second', body: 'Another one' });
ok('superadmin email is never recorded', db.push_broadcasts.at(-1).sent_by === 'Superadmin');
ok('too long or empty text is refused', (await call('adm', { action: 'broadcast', title: 'x'.repeat(61), body: 'ok ok' }))[0] === 400 && (await call('adm', { action: 'broadcast', title: 'Hey there', body: '' }))[0] === 400);

// 4. The signature the push services check
const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(sent[0].h.get('authorization'));
const vk = await crypto.subtle.importKey('raw', U(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
ok('signature is valid and for the right service', m[4] === k1.publicKey && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk, U(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`))
  && JSON.parse(Buffer.from(m[2], 'base64url')).aud === new URL(sent[0].url).origin);

// 5. Project updates, opened the way a phone would
async function open(body) {
  const b = new Uint8Array(body); const salt = b.slice(0, 16); const as = b.slice(21, 86); const p = U(ua.p256dh);
  const priv = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: Buffer.from(p.slice(1, 33)).toString('base64url'), y: Buffer.from(p.slice(33)).toString('base64url'), d: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94' }, EC, false, ['deriveBits']);
  const sh = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', as, EC, false, []) }, priv, 256);
  const hk = async (s, i, info, len) => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', i, 'HKDF', false, ['deriveBits']), len * 8);
  const ikm = await hk(U(ua.auth), sh, Buffer.concat([Buffer.from('WebPush: info\0'), p, as]), 32);
  const key = await crypto.subtle.importKey('raw', await hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12) }, key, b.slice(86)));
  return JSON.parse(Buffer.from(out.slice(0, out.lastIndexOf(2))).toString());
}
const id = db.project_requests[0].id;
sent.length = 0;
const [, pr] = await call('adm', { action: 'project', request_id: id, kind: 'quote' });
const note = await open(sent[0].body);
ok('quotation: right student, price and link', pr.delivered === 2 && note.title === '💰 Your quotation is ready: ₹12,500' && note.body === 'Smart helmet' && note.url === `/dashboard.html?project=${id}&to=money`);
ok('a step the project is not at is refused', (await call('adm', { action: 'project', request_id: id, kind: 'complete' }))[0] === 409);
ok('made-up kinds and ids are refused', (await call('adm', { action: 'project', request_id: id, kind: 'toString' }))[0] === 400 && (await call('adm', { action: 'project', request_id: 'x&y', kind: 'quote' }))[0] === 400);
sent.length = 0; await call('adm', { action: 'project', request_id: id, kind: 'payment' });
ok('payment shows the amount', (await open(sent[0].body)).title === '₹ Payment received: ₹3,000');
ok('address check', !pushOrigin('http://fcm.googleapis.com/x') && !pushOrigin('https://notgoogleapis.com/x') && !pushOrigin('https://fcm.googleapis.com:8443/x') && pushOrigin('https://updates.push.services.mozilla.com/x'));
console.log(`\n${n}/${n} passed`);
