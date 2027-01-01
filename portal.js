// Shared helpers for the student portal (login.html, reset-password.html, dashboard.html, admin.html).
// Needs supabase-config.js and the Supabase library loaded first.
(function () {
  const cfg = window.TF_SUPABASE || {};
  const ready = Boolean(cfg.url && cfg.anonKey && window.supabase);

  // A login token lasts about an hour. The library renews it by the phone's own clock, so a phone with a wrong
  // clock keeps sending an expired token ("JWT expired"). The server refuses such a request before doing anything,
  // so it is safe to renew the login and send the same request once more.
  const TOKEN_EXPIRED = /jwt expired|"exp" claim/i;
  let renewing = null;
  const renewLogin = () => renewing || (renewing = sb.auth.refreshSession()
    .then(({ data }) => (data && data.session ? data.session.access_token : null))
    .catch(() => null)
    .finally(() => { renewing = null; }));
  async function fetchWithRenew(input, init = {}) {
    const res = await window.fetch(input, init);
    if (![400, 401, 403].includes(res.status) || String(input.url || input).includes('/auth/v1/')) return res;
    const text = await res.clone().text().catch(() => '');
    if (!TOKEN_EXPIRED.test(text.replace(/\\"/g, '"'))) return res;
    const token = await renewLogin();
    if (!token) return res;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return window.fetch(input, { ...init, headers });
  }

  const sb = ready
    ? window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: fetchWithRenew },
    })
    : null;

  const BUSINESS_EMAIL = 'techfusionteamwork@gmail.com';
  const WHATSAPP = '919689633915';
  // Shown at registration, on the quotation / payment box and on documents.
  const REFUND_NOTE = 'Payments are non-refundable once work on your project has started.';
  const WEB3FORMS_KEY = '52d1851d-042a-42e7-a43d-a26cedfd09fe';

  // The project journey, in order (rejected / cancelled are end states outside it).
  const STATUSES = [
    { key: 'submitted', label: 'Waiting for approval' },
    { key: 'approved', label: 'Approved' },
    { key: 'quoted', label: 'Quotation' },
    { key: 'finalized', label: 'Finalized' },
    { key: 'in_progress', label: 'In progress' },
    { key: 'completed', label: 'Completed' },
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));
  STATUS_LABEL.rejected = 'Not accepted';
  STATUS_LABEL.cancelled = 'Cancelled';

  // Price, paid and balance for a request and its payments.
  function totals(r, payments = []) {
    const price = r.final_price ?? r.quoted_price;
    const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
    return { price: price === null || price === undefined ? null : Number(price), paid, balance: price == null ? null : Math.max(0, Number(price) - paid) };
  }

  // Shrinks a photo to at most 1600 px and re-encodes it as JPEG, so uploads stay small (well under 5 MB).
  async function compressImage(file, max = 1600, quality = 0.82) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('That file is not a photo we can read.'));
        i.src = url;
      });
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new Error('Could not process that photo.');
      return blob;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Accepts YouTube, Google Drive, Instagram and other https links.
  const validVideoUrl = (u) => /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(String(u || '').trim());

  // ── Project photos & video links, shared by the student dashboard and the admin panel ──
  async function loadMedia(requestId) {
    const { data, error } = await sb.from('project_media').select('*').eq('request_id', requestId).order('created_at');
    if (error) throw error;
    const rows = data || [];
    const paths = rows.filter((m) => m.kind === 'photo').map((m) => m.path);
    if (paths.length) {
      const { data: signed } = await sb.storage.from('project-media').createSignedUrls(paths, 3600);
      const byPath = Object.fromEntries((signed || []).map((x) => [x.path, x.signedUrl]));
      rows.forEach((m) => { if (m.kind === 'photo') m.src = byPath[m.path] || ''; });
    }
    return rows;
  }

  async function addPhoto(requestId, file, caption) {
    if (!/^image\//.test(file.type)) throw new Error('Please choose a photo (JPG, PNG or WebP).');
    const blob = await compressImage(file);
    const path = `${requestId}/${(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))}.jpg`;
    const up = await sb.storage.from('project-media').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw up.error;
    const { error } = await sb.from('project_media').insert({ request_id: requestId, kind: 'photo', path, caption: caption || null });
    if (error) {
      await sb.storage.from('project-media').remove([path]);
      throw error;
    }
  }

  async function addVideo(requestId, url, caption) {
    if (!validVideoUrl(url)) throw new Error('Please paste a full link starting with https:// (YouTube, Google Drive, …).');
    const { error } = await sb.from('project_media').insert({ request_id: requestId, kind: 'video', url: url.trim(), caption: caption || null });
    if (error) throw error;
  }

  // PPT / PDF files from the student (reference paper, synopsis, slides…).
  const DOC_MAX = 20 * 1024 * 1024;
  const DOC_LIMIT = 5;
  const DOC_TYPES = {
    pdf: 'application/pdf',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  const DOC_ACCEPT = `.pdf,.ppt,.pptx,${Object.values(DOC_TYPES).join(',')}`;
  const docExt = (name) => (/\.(pdf|pptx?)$/i.exec(String(name || '')) || ['', ''])[1].toLowerCase();

  // Why a file can't be added, or '' when it is fine. Looks at the first bytes too, so a renamed file is caught.
  async function docProblem(file) {
    const ext = docExt(file.name);
    if (!ext) return `${file.name} is not a PPT or PDF file.`;
    if (file.size > DOC_MAX) return `${file.name} is larger than 20 MB.`;
    let head;
    try {
      head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    } catch (err) {
      return `${file.name} could not be read. Please choose it again.`;
    }
    const starts = (...bytes) => bytes.every((b, i) => head[i] === b);
    const ok = ext === 'pdf' ? String.fromCharCode(...head).includes('%PDF')
      : ext === 'pptx' ? starts(0x50, 0x4b)
        : starts(0xd0, 0xcf, 0x11, 0xe0);
    return ok ? '' : `${file.name} does not open as a ${ext.toUpperCase()} file. Please check it and try again.`;
  }

  async function addDocument(requestId, file) {
    const problem = await docProblem(file);
    if (problem) throw new Error(problem);
    const ext = docExt(file.name);
    const path = `${requestId}/${(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))}.${ext}`;
    // Phones and PCs without Office often give no file type, so it is set from the extension.
    const body = file.slice(0, file.size, DOC_TYPES[ext]);
    const up = await sb.storage.from('project-media').upload(path, body, { contentType: DOC_TYPES[ext], upsert: false });
    if (up.error) throw up.error;
    const name = file.name.length > 200 ? `${file.name.slice(0, 190)}.${ext}` : file.name;
    const { error } = await sb.from('project_media').insert({ request_id: requestId, kind: 'document', path, name, size_bytes: file.size });
    if (error) {
      await sb.storage.from('project-media').remove([path]);
      throw error;
    }
  }

  async function removeMedia(m) {
    const { data, error } = await sb.from('project_media').delete().eq('id', m.id).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('You can only remove items you added.');
    if (m.path) await sb.storage.from('project-media').remove([m.path]);
  }

  // HTML for the media list + add forms. canRemove(m) decides which items get a Remove button.
  function mediaHtml(requestId, media, { canAdd, canRemove }) {
    const photos = media.filter((m) => m.kind === 'photo');
    const videos = media.filter((m) => m.kind === 'video');
    const docs = media.filter((m) => m.kind === 'document');
    return `
      <div class="media" data-media="${esc(requestId)}">
        ${photos.length ? `<div class="media-photos">${photos.map((m) => `
          <figure>
            <a href="${esc(m.src)}" target="_blank" rel="noopener"><img src="${esc(m.src)}" alt="${esc(m.caption || 'Project photo')}" loading="lazy"></a>
            ${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}
            ${canRemove(m) ? `<button type="button" class="media-x" data-remove-media="${esc(m.id)}" aria-label="Remove photo">×</button>` : ''}
          </figure>`).join('')}</div>` : ''}
        ${videos.length ? `<ul class="media-videos">${videos.map((m) => `
          <li><a href="${esc(m.url)}" target="_blank" rel="noopener">▶ ${esc(m.caption || m.url)}</a>
            ${canRemove(m) ? `<button type="button" class="link-btn" data-remove-media="${esc(m.id)}">Remove</button>` : ''}</li>`).join('')}</ul>` : ''}
        ${docs.length ? `<ul class="file-list">${docs.map((m) => `
          <li>
            <span class="file-name">📄 ${esc(m.name)}<small>${m.size_bytes ? `${fileSize(m.size_bytes)} · ` : ''}${fmtDate(m.created_at)}</small></span>
            <span class="file-actions">
              <button type="button" class="btn btn-yellow btn-xs" data-doc-download="${esc(m.id)}">Download</button>
              ${canRemove(m) ? `<button type="button" class="link-btn" data-remove-media="${esc(m.id)}">Remove</button>` : ''}
            </span>
          </li>`).join('')}</ul>` : ''}
        ${!media.length ? '<p class="media-empty">No photos, files or video links yet.</p>' : ''}
        ${canAdd ? `
        <div class="media-add">
          <form class="pform media-form" data-add-video="${esc(requestId)}" novalidate>
            <label>Video link (YouTube, Google Drive…)
              <input type="url" name="url" placeholder="https://youtu.be/…" maxlength="500">
            </label>
            <label>Title (optional)
              <input type="text" name="caption" maxlength="120" placeholder="e.g. Working demo">
            </label>
            <button type="submit" class="btn btn-ghost btn-sm">Add video link</button>
          </form>
          <form class="pform media-form" data-add-photo="${esc(requestId)}" novalidate>
            <label>Photos (up to 10, JPG / PNG)
              <input type="file" name="file" accept="image/*" multiple>
            </label>
            <label>Caption (optional)
              <input type="text" name="caption" maxlength="120" placeholder="e.g. Circuit wiring">
            </label>
            <button type="submit" class="btn btn-ghost btn-sm">Upload photos</button>
          </form>
          <form class="pform media-form media-form-wide" data-add-doc="${esc(requestId)}" novalidate>
            <label>PPT / PDF files (up to ${DOC_LIMIT}, 20 MB each)
              <input type="file" name="file" accept="${DOC_ACCEPT}" multiple>
            </label>
            <button type="submit" class="btn btn-ghost btn-sm">Upload files</button>
          </form>
        </div>
        <p class="msg" data-media-msg hidden></p>` : ''}
      </div>`;
  }

  // Wires the add / remove controls inside `root` (event delegation). onChange(requestId) re-renders.
  function wireMedia(root, { getMedia, onChange }) {
    const say = (box, text, ok) => {
      const m = box.querySelector('[data-media-msg]');
      if (!m) { if (!ok && window.TFUI) window.TFUI.toast(text, { tone: 'error' }); return; }
      m.hidden = false; m.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; m.textContent = text;
    };
    root.addEventListener('submit', async (e) => {
      const f = e.target;
      const box = f.closest('[data-media]');
      if (!box || !(f.dataset.addVideo || f.dataset.addPhoto || f.dataset.addDoc)) return;
      e.preventDefault();
      const rid = box.dataset.media;
      const btn = f.querySelector('[type="submit"]');
      const label = btn.textContent;
      btn.disabled = true;
      let added = 0;
      try {
        if (f.dataset.addVideo) {
          await addVideo(rid, f.url.value, f.caption.value.trim());
        } else if (f.dataset.addDoc) {
          const files = [...f.file.files];
          if (!files.length) throw new Error('Choose one or more PPT or PDF files first.');
          const have = getMedia(rid).filter((m) => m.kind === 'document').length;
          if (have + files.length > DOC_LIMIT) throw new Error(`You can add up to ${DOC_LIMIT} PPT / PDF files per project${have ? ` (${have} added already)` : ''}.`);
          for (const file of files) { const problem = await docProblem(file); if (problem) throw new Error(problem); }
          for (let i = 0; i < files.length; i += 1) {
            btn.textContent = `Uploading ${i + 1} of ${files.length}…`;
            await addDocument(rid, files[i]);
            added += 1;
          }
        } else {
          const files = [...f.file.files];
          if (!files.length) throw new Error('Choose one or more photos first.');
          for (let i = 0; i < files.length; i += 1) {
            btn.textContent = `Uploading ${i + 1} of ${files.length}…`;
            await addPhoto(rid, files[i], f.caption.value.trim());
          }
        }
        await onChange(rid, 'Added.');
      } catch (err) {
        btn.disabled = false;
        btn.textContent = label;
        const text = err.message || String(err);
        if (added) {
          // Some files went through before this one failed: show them, so they are not uploaded twice.
          await onChange(rid, `${added} file${added > 1 ? 's' : ''} added.`);
          if (window.TFUI) window.TFUI.toast(`The rest could not be added: ${text}`, { tone: 'error' });
        } else say(box, text, false);
      }
    });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-doc-download]');
      if (!b) return;
      const box = b.closest('[data-media]');
      const m = getMedia(box.dataset.media).find((x) => x.id === b.dataset.docDownload);
      if (!m) return;
      b.disabled = true;
      try {
        const { data, error } = await sb.storage.from('project-media').createSignedUrl(m.path, 120, { download: m.name });
        if (error || !data) throw new Error(error ? error.message : 'Could not open the file.');
        window.location.href = data.signedUrl;
      } catch (err) {
        say(box, `Could not download ${m.name}: ${err.message || err}`, false);
      }
      b.disabled = false;
    });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-remove-media]');
      if (!b) return;
      const box = b.closest('[data-media]');
      const m = getMedia(box.dataset.media).find((x) => x.id === b.dataset.removeMedia);
      if (!m || !(window.TFUI ? await window.TFUI.confirm(b, { yes: 'Remove', danger: true }) : window.confirm('Remove?'))) return;
      b.disabled = true;
      try {
        await removeMedia(m);
        await onChange(box.dataset.media, 'Removed.');
      } catch (err) {
        b.disabled = false;
        say(box, err.message || String(err), false);
      }
    });
  }

  // ── Chat: one conversation per project between the student and Tech Fusion ──
  async function loadChat(requestId) {
    const { data, error } = await sb.from('chat_messages').select('*').eq('request_id', requestId).order('created_at');
    if (error) throw error;
    return data || [];
  }

  async function sendChat(requestId, body, asAdmin) {
    const text = String(body || '').trim();
    if (!text) throw new Error('Type a message first.');
    if (text.length > 2000) throw new Error('Please keep a message under 2000 characters.');
    const { data, error } = await sb.from('chat_messages').insert({ request_id: requestId, body: text, from_admin: !!asAdmin }).select().single();
    if (error) throw error;
    return data;
  }

  // Marks the other side's messages as read.
  async function markChatRead(requestId, asAdmin) {
    await sb.rpc('mark_chat_read', { rid: requestId, as_admin: !!asAdmin });
  }

  // { requestId: number of unread messages from the other side }
  async function unreadCounts(asAdmin) {
    const { data, error } = await sb.from('chat_messages').select('request_id').is('read_at', null).eq('from_admin', !asAdmin).limit(5000);
    if (error) return {};
    return (data || []).reduce((m, x) => { m[x.request_id] = (m[x.request_id] || 0) + 1; return m; }, {});
  }

  // Calls onMessage(row) for every new message this user may see. Live via Supabase Realtime,
  // with a slow poll as a safety net. Returns a stop() function.
  function watchChat(onMessage, onPoll) {
    let channel = null;
    try {
      channel = sb.channel('chat-messages')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => onMessage(payload.new))
        .subscribe();
    } catch (err) { channel = null; }
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && onPoll) onPoll(); }, 20000);
    return () => { clearInterval(timer); if (channel) sb.removeChannel(channel); };
  }

  const chatTime = (v) => new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

  function chatLogHtml(messages, asAdmin) {
    if (!messages.length) {
      return `<p class="chat-empty">${asAdmin ? 'No messages yet. Write to the student below.' : 'No messages yet. Ask us anything about your project — we usually reply the same day.'}</p>`;
    }
    return messages.map((m) => {
      const mine = m.from_admin === !!asAdmin;
      const who = mine ? 'You' : (m.from_admin ? 'Tech Fusion' : (m.sender_name || 'Student'));
      return `
        <div class="chat-msg ${mine ? 'mine' : 'theirs'}">
          <div class="chat-bubble">${esc(m.body)}</div>
          <div class="chat-meta">${esc(who)} · ${chatTime(m.created_at)}${mine && m.read_at ? ' · Seen' : ''}</div>
        </div>`;
    }).join('');
  }

  const REACTIONS = ['👍', '🙏', '✅', '👌', '😊', '🎉'];

  function chatHtml(requestId, messages, { asAdmin = false, notifyLabel = '' } = {}) {
    return `
      <div class="chat" data-chat="${esc(requestId)}">
        <div class="chat-log" aria-live="polite">${chatLogHtml(messages, asAdmin)}</div>
        <form class="chat-form" novalidate>
          <div class="react-dock" role="group" aria-label="Quick replies">${REACTIONS.map((x) => `<button type="button" class="react" data-react="${x}" aria-label="Send ${x}">${x}</button>`).join('')}</div>
          <textarea name="body" rows="2" maxlength="2000" placeholder="Type a message…" aria-label="Message"></textarea>
          <button type="submit" class="btn btn-yellow btn-sm">Send</button>
          ${notifyLabel ? `<label class="check chat-notify"><input type="checkbox" name="notify" checked> ${esc(notifyLabel)}</label>` : ''}
          <p class="msg msg-error" data-chat-msg hidden></p>
        </form>
      </div>`;
  }

  // Redraws only the messages of an open chat (keeps what is being typed) and scrolls to the newest.
  function updateChatLog(root, requestId, messages, asAdmin) {
    const box = root.querySelector(`[data-chat="${CSS.escape(requestId)}"]`);
    if (!box) return false;
    const log = box.querySelector('.chat-log');
    log.innerHTML = chatLogHtml(messages, asAdmin);
    log.scrollTop = log.scrollHeight;
    return true;
  }

  // Send on button or Enter (Shift+Enter = new line). onSent(requestId, row, form) runs after a successful send.
  // Reactions from the dock send right away, never email, and keep what is typed in the box.
  function wireChat(root, { asAdmin = false, onSent }) {
    async function send(f, text, reaction) {
      const box = f.closest('[data-chat]');
      const err = f.querySelector('[data-chat-msg]');
      const btn = f.querySelector('[type="submit"]');
      err.hidden = true;
      btn.disabled = true;
      try {
        const row = await sendChat(box.dataset.chat, text, asAdmin);
        const notify = !reaction && (!f.notify || f.notify.checked);
        if (!reaction) f.body.value = '';
        await onSent(box.dataset.chat, row, notify);
      } catch (ex) {
        err.hidden = false;
        err.textContent = `Not sent: ${ex.message || ex}`;
      }
      btn.disabled = false;
      const ta = root.querySelector(`[data-chat="${CSS.escape(box.dataset.chat)}"] textarea`);
      if (ta && !reaction) ta.focus();
    }
    root.addEventListener('submit', (e) => {
      const f = e.target.closest('.chat-form');
      if (!f) return;
      e.preventDefault();
      send(f, f.body.value, false);
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-react]');
      const f = b && b.closest('.chat-form');
      if (!f) return;
      b.classList.remove('pop');
      void b.offsetWidth;
      b.classList.add('pop');
      send(f, b.dataset.react, true);
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !e.target.closest('.chat-form')) return;
      if (window.matchMedia('(pointer: coarse)').matches) return; // phones: Enter makes a new line, tap Send
      e.preventDefault();
      e.target.closest('.chat-form').requestSubmit();
    });
  }

  // ── Project files from Tech Fusion (report, PPT, code…): admins upload, the student downloads once paid in full ──
  const FILE_MAX = 50 * 1024 * 1024;
  const fileSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  async function loadFiles(requestId) {
    let q = sb.from('project_files').select('*').order('created_at');
    if (requestId) q = q.eq('request_id', requestId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function uploadFile(requestId, file) {
    if (file.size > FILE_MAX) throw new Error(`${file.name} is larger than 50 MB.`);
    const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-120) || 'file';
    const path = `${requestId}/${(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))}-${safe}`;
    const up = await sb.storage.from('project-files').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
    if (up.error) throw up.error;
    const { data, error } = await sb.from('project_files').insert({ request_id: requestId, path, name: file.name.slice(0, 200), size_bytes: file.size }).select().single();
    if (error) {
      await sb.storage.from('project-files').remove([path]);
      throw error;
    }
    return data;
  }

  async function downloadFile(f) {
    const { data, error } = await sb.storage.from('project-files').createSignedUrl(f.path, 120, { download: f.name });
    if (error || !data) throw new Error(error && /not.?found|row-level|permission/i.test(error.message) ? 'This file is locked until the project is paid in full.' : (error ? error.message : 'Could not open the file.'));
    window.location.href = data.signedUrl;
  }

  async function removeFile(f) {
    const { data, error } = await sb.from('project_files').delete().eq('id', f.id).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('Only admins can remove files.');
    await sb.storage.from('project-files').remove([f.path]);
  }

  function filesListHtml(files, { canDownload, canRemove }) {
    if (!files.length) return '';
    return `<ul class="file-list">${files.map((f) => `
      <li>
        <span class="file-name">📄 ${esc(f.name)}<small>${f.size_bytes ? fileSize(f.size_bytes) : ''} · ${fmtDate(f.created_at)}</small></span>
        <span class="file-actions">
          ${canDownload ? `<button type="button" class="btn btn-yellow btn-xs" data-file-download="${esc(f.id)}">Download</button>` : '<span class="file-lock" title="Locked until paid in full">🔒</span>'}
          ${canRemove ? `<button type="button" class="link-btn" data-file-remove="${esc(f.id)}">remove</button>` : ''}
        </span>
      </li>`).join('')}</ul>`;
  }

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const fmtDate = (v) => {
    if (!v) return '—';
    const d = new Date(String(v).length === 10 ? `${v}T00:00:00` : v);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const money = (v) => (v === null || v === undefined || v === '' ? '—'
    : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

  // Absolute URL of another page in the same folder, e.g. pageUrl('dashboard.html?new=1').
  const pageUrl = (name) => new URL(name, window.location.href).href;

  const go = (name) => { window.location.href = name; };

  function whatsappLink(text, number = WHATSAPP) {
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  }

  // Turns a 10-digit Indian mobile into a wa.me number; returns '' when it does not look like one.
  function waNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return digits;
    return '';
  }

  // Friendly wording for Supabase auth errors.
  function authMessage(err) {
    const m = String((err && err.message) || err || '');
    if (/invalid login credentials/i.test(m)) return 'Wrong email or password.';
    if (/email not confirmed/i.test(m)) return 'Please confirm your email first — check your inbox for the link we sent.';
    if (/already registered|already been registered/i.test(m)) return 'An account with this email already exists. Log in instead, or use "Forgot password".';
    if (/password should be at least/i.test(m)) return 'Password must be at least 8 characters.';
    if (/rate limit|too many/i.test(m)) return 'Too many attempts. Please wait a minute and try again.';
    if (/failed to fetch|network/i.test(m)) return 'Could not reach the server. Check your internet connection.';
    return m || 'Something went wrong. Please try again.';
  }

  async function getUser() {
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session ? data.session.user : null;
  }

  // Sends to login.html when nobody is logged in. Resolves the user otherwise.
  async function requireUser(next) {
    const user = await getUser();
    if (!user) {
      go(`login.html${next ? `?next=${encodeURIComponent(next)}` : ''}`);
      return new Promise(() => {}); // page is leaving
    }
    return user;
  }

  async function isAdmin() {
    const role = await myRole();
    return role === 'admin' || role === 'superadmin';
  }

  // 'superadmin', 'admin' or 'student' (decided by the database, see supabase/schema.sql).
  async function myRole() {
    if (!sb) return 'student';
    const { data, error } = await sb.rpc('my_role');
    const role = !error && typeof data === 'string' ? data : 'student';
    try { localStorage.setItem('tf-role', role); } catch (err) { /* storage blocked */ }
    return role;
  }

  async function signOut() {
    try { localStorage.removeItem('tf-role'); } catch (err) { /* storage blocked */ }
    if (window.TFPush) await window.TFPush.forget();
    if (sb) await sb.auth.signOut();
    go('login.html');
  }

  // Shown on portal pages until supabase-config.js is filled in.
  function notConfigured(el) {
    el.innerHTML = `
      <div class="portal-card portal-notice">
        <h2>Student login is almost ready</h2>
        <p>The accounts system has not been connected yet. Until then, register your project on the
          <a href="index.html#register">home page</a> or message us on
          <a href="${whatsappLink('Hi Tech Fusion, I want to register a project.')}" target="_blank" rel="noopener">WhatsApp</a>.</p>
      </div>`;
  }

  async function postJSON(url, payload, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      return res.ok && String(data.success) === 'true';
    } catch (err) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // Emails Tech Fusion (FormSubmit, Web3Forms as backup). When `reply` is given, FormSubmit also
  // sends it to `toEmail` as an auto-reply, which is how students get their confirmation / finalize email.
  async function sendMail({ subject, toEmail, toName, reply, fields }) {
    const ok = await postJSON(`https://formsubmit.co/ajax/${BUSINESS_EMAIL}`, {
      _subject: subject,
      _template: 'table',
      _captcha: 'false',
      ...(reply ? { _autoresponse: reply } : {}),
      email: toEmail,
      name: toName,
      ...fields,
    });
    if (ok) return 'sent';
    const backup = await postJSON('https://api.web3forms.com/submit', {
      access_key: WEB3FORMS_KEY,
      subject: `${subject} (backup)`,
      from_name: 'Tech Fusion website',
      replyto: toEmail,
      name: toName,
      email: toEmail,
      ...fields,
    });
    return backup ? 'backup' : 'failed';
  }

  // Header user menu: fills [data-user-email] and wires [data-signout] buttons.
  // The website's own sections, so a logged-in student or admin can browse the whole site.
  const SITE_LINKS = [['index.html', 'Home'], ['index.html#services', 'Services'], ['index.html#projects', 'Projects'],
    ['index.html#training', 'Training'], ['index.html#gallery', 'Gallery'], ['index.html#contact', 'Contact'], ['install.html', '📱 Get the app']];
  function siteMenu() {
    const right = document.querySelector('.portal-nav .portal-nav-right');
    if (!right || document.querySelector('.site-links')) return;
    const links = SITE_LINKS.map(([href, label]) => `<a href="${href}">${label}</a>`).join('');
    const nav = document.createElement('nav');
    nav.className = 'site-links';
    nav.setAttribute('aria-label', 'Website');
    nav.innerHTML = links;
    right.before(nav);
    const menu = document.createElement('details');
    menu.className = 'site-menu';
    menu.innerHTML = `<summary>Website</summary><div class="site-menu-list">${links}</div>`;
    right.prepend(menu);
    document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
  }

  function wireHeader(user) {
    if (user) siteMenu();
    document.querySelectorAll('[data-user-email]').forEach((el) => { el.textContent = user ? user.email : ''; });
    document.querySelectorAll('[data-signout]').forEach((b) => {
      b.hidden = !user;
      b.addEventListener('click', async () => {
        if (window.TFUI && !await window.TFUI.confirm(b, { text: 'Log out?', yes: 'Log out', no: 'Stay' })) return;
        signOut();
      });
    });
  }

  // Team members saved with a project: [{ name, phone }], cleaned for display.
  function teamOf(r) {
    const list = r && Array.isArray(r.team_members) ? r.team_members : [];
    return list.filter((m) => m && m.name).map((m) => ({ name: String(m.name).slice(0, 80), phone: String(m.phone || '').slice(0, 20) }));
  }

  window.TF = {
    teamOf,
    totals, compressImage, validVideoUrl, loadMedia, addPhoto, addVideo, addDocument, docProblem, DOC_LIMIT, removeMedia, mediaHtml, wireMedia,
    loadChat, sendChat, markChatRead, unreadCounts, watchChat, chatHtml, updateChatLog, wireChat,
    loadFiles, uploadFile, downloadFile, removeFile, filesListHtml, fileSize, FILE_MAX,
    sb, ready, STATUSES, STATUS_LABEL, BUSINESS_EMAIL, WHATSAPP, REFUND_NOTE,
    esc, fmtDate, money, pageUrl, go, whatsappLink, waNumber, authMessage,
    getUser, requireUser, isAdmin, myRole, signOut, notConfigured, sendMail, wireHeader,
  };
})();
