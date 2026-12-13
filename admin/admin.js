/* Admin page for the work cards (nxrnt.com/admin/).

   - admin/vault.json holds a GitHub fine-grained token, encrypted with your
     password: PBKDF2-SHA256 (600,000 rounds) → AES-256-GCM, via Web Crypto.
     The password and the plain token never leave this tab and are never
     stored; locking or reloading forgets them.
   - Projects are read from data/projects/*.csv on GitHub (main). Edits wait
     in the bin until Publish, which writes every changed file in one commit.
     That push runs the deploy (YouTube + TikTok views, then the site).
   - Preview mode, on this Mac only: http://127.0.0.1:8770/admin/?demo
     (python3 scripts/admin-preview.py). Loads the local CSVs, never talks to
     GitHub, saves nothing. ?demo=lock and ?demo=setup show those screens. */

'use strict';

const REPO   = 'Nxrnt/Nxrnt.github.io';
const BRANCH = 'main';
const FILES  = { short: 'data/projects/shorts.csv', long: 'data/projects/long.csv' };
const VAULT  = 'admin/vault.json';
const BASE_COLUMNS  = ['Client', 'Video Name', 'Link', 'Instagram Views', 'TikTok Views', 'Badge',
                       'Format', 'Thumbnail', 'Views Text'];
const EXTRA_COLUMNS = ['TikTok Link', 'Instagram Link'];
const KDF_ROUNDS = 600000;

const params = new URLSearchParams(location.search);
const LOCAL  = ['127.0.0.1', 'localhost'].includes(location.hostname);
const DEMO   = LOCAL && params.has('demo');

const $ = id => document.getElementById(id);
const state = {
  token: null,
  files: {},              /* kind → { header, sha } as loaded */
  rows:  { short: [], long: [] },
  thumbs: [],             /* { path, base64, url } waiting to be published */
  changes: 0,
  tab: 'short',
  editing: null,          /* { kind, index } or null for a new project */
  live: { yt: {}, tiktok: {} },
};

/* ---------- helpers ---------- */

let toastTimer = 0;
function toast(text, kind = '') {
  const el = $('toast');
  clearTimeout(toastTimer);
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.hidden = false;
  if (kind !== 'error') toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
}

const b64 = {
  fromBytes: bytes => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); },
  toBytes: str => Uint8Array.from(atob(str), c => c.charCodeAt(0)),
  fromText: text => b64.fromBytes(new TextEncoder().encode(text)),
  toText: str => new TextDecoder().decode(b64.toBytes(str.replace(/\s/g, ''))),
};

/* "86K" → "86000", "1.2M" → "1200000", "235,000" → "235000", "" → "" (null = not a number) */
function parseCount(v) {
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (!s) return '';
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/i);
  if (!m) return null;
  return String(Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1)));
}

function shortCount(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (Math.floor(n / 1e5) / 10) + 'M';
  if (n >= 1e3) return (n >= 1e4 ? Math.floor(n / 1e3) : Math.floor(n / 100) / 10) + 'K';
  return String(n);
}

function youtubeId(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|\/shorts\/|\/live\/|[?&]v=|\/embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}

/* Strips tracking from a pasted link, keeping only what's needed to find the video.
     YouTube    → https://www.youtube.com/shorts/ID or /watch?v=ID (drops si, feature, pp, t…)
     TikTok     → https://www.tiktok.com/@user/video/ID (drops is_from_webapp, sender_device, _r, _t…)
     Instagram  → https://www.instagram.com/reel/ID/ (drops igsh, utm_source…)
     anything else: drops utm_*, fbclid, gclid, si, igsh and similar, plus #fragments
   Not a URL: returned as typed. */
const TRACKING = /^(utm_|fbclid$|gclid$|dclid$|msclkid$|mc_[ce]id$|si$|igsh$|igshid$|feature$|pp$|ref$|ref_src$|_r$|_t$|is_from_webapp$|sender_device$|share_|context$|tt_from$|ttclid$|twclid$|li_fat_id$|_hsenc$|_hsmi$|mkt_tok$|yclid$|wbraid$|gbraid$)/i;

function cleanLink(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  let u;
  try { u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return text; }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');

  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const id = youtubeId(u.href);
    if (id) return u.pathname.startsWith('/shorts/') ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
  }
  if (host.endsWith('tiktok.com')) {
    const m = u.pathname.match(/^\/(@[^/]+)\/(video|photo)\/(\d+)/);
    if (m) return `https://www.tiktok.com/${m[1]}/${m[2]}/${m[3]}`;
    return `https://${u.hostname}${u.pathname}`; /* short vm./vt. links: path only */
  }
  if (host === 'instagram.com') {
    const m = u.pathname.match(/^\/(?:[^/]+\/)?(reels?|p|tv)\/([\w-]+)/);
    if (m) return `https://www.instagram.com/${m[1] === 'reels' ? 'reel' : m[1]}/${m[2]}/`;
    return `https://www.instagram.com${u.pathname}`;
  }
  for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
  u.hash = '';
  return u.href;
}

const LINK_FIELDS = ['Link', 'TikTok Link', 'Instagram Link'];

const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'thumb';
const make = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- CSV (same rules as the site's parser) ---------- */

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

function toCsv(header, rows) {
  const cell = v => {
    const s = String(v ?? '').trim();
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows.map(r => header.map(h => r[h] ?? ''))]
    .map(r => r.map(cell).join(',')).join('\n') + '\n';
}

function headerFor(kind) {
  const header = [...(state.files[kind]?.header || BASE_COLUMNS)];
  for (const col of [...BASE_COLUMNS, ...EXTRA_COLUMNS]) {
    if (!header.includes(col) && state.rows[kind].some(r => String(r[col] || '').trim())) header.push(col);
  }
  return header;
}

/* ---------- GitHub API ---------- */

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: 'no-store',
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg += ' ' + ((await res.json()).message || ''); } catch {}
    const err = new Error(msg.trim());
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

async function readRepoFile(path) {
  if (DEMO) {
    const text = await fetch(`../${path}`, { cache: 'no-store' }).then(r => r.text());
    return { text, sha: 'demo' };
  }
  const data = await gh(`/repos/${REPO}/contents/${path}?ref=${BRANCH}`);
  return { text: b64.toText(data.content), sha: data.sha };
}

/* One commit with every file: [{ path, base64 }] */
async function commitFiles(files, message) {
  const ref    = await gh(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
  const parent = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
  const tree = [];
  for (const f of files) {
    const blob = await gh(`/repos/${REPO}/git/blobs`, { method: 'POST', body: { content: f.base64, encoding: 'base64' } });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: parent.tree.sha, tree } });
  const commit  = await gh(`/repos/${REPO}/git/commits`, {
    method: 'POST', body: { message, tree: newTree.sha, parents: [ref.object.sha] },
  });
  await gh(`/repos/${REPO}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: commit.sha } });
  return commit.sha;
}

/* ---------- vault (Web Crypto) ---------- */

async function deriveKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptToken(token, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv   = crypto.getRandomValues(new Uint8Array(12));
  const key  = await deriveKey(password, salt, KDF_ROUNDS);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  return { v: 1, kdf: 'PBKDF2-SHA256', rounds: KDF_ROUNDS, cipher: 'AES-256-GCM',
           salt: b64.fromBytes(salt), iv: b64.fromBytes(iv), data: b64.fromBytes(new Uint8Array(data)) };
}

async function decryptToken(vault, password) {
  const key = await deriveKey(password, b64.toBytes(vault.salt), vault.rounds);
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.toBytes(vault.iv) }, key, b64.toBytes(vault.data));
  return new TextDecoder().decode(out);
}

/* ---------- screens ---------- */

function show(screen) {
  for (const id of ['unlock', 'setup', 'app']) $(id).hidden = id !== screen;
  document.body.dataset.screen = screen;
}

let vault = null;
let failures = 0;

async function start() {
  if (DEMO) $('demo-strip').hidden = false;
  if (!window.crypto?.subtle) { show('unlock'); $('unlock-msg').textContent = 'This page needs https.'; return; }
  if (DEMO) {
    const which = params.get('demo');
    if (which === 'lock' || which === 'setup') return show(which === 'lock' ? 'unlock' : 'setup');
    await openApp();
    return;
  }
  try {
    const res = await fetch('vault.json', { cache: 'no-store' });
    vault = res.ok ? await res.json() : null;
  } catch { vault = null; }
  show(vault && !params.has('setup') ? 'unlock' : 'setup');
}

async function openApp() {
  show('app');
  await loadProjects();
}

$('unlock-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter;
  const msg = $('unlock-msg');
  btn.disabled = true;
  btn.textContent = 'Unlocking…';
  msg.textContent = '';
  try {
    if (!DEMO) state.token = await decryptToken(vault, $('unlock-pw').value);
    $('unlock-pw').value = '';
    failures = 0;
    await openApp();
  } catch (err) {
    state.token = null;
    failures += 1;
    show('unlock');
    msg.textContent = err.status ? `GitHub said ${err.message}. The token may have expired: set up again.` : 'Wrong password.';
    $('unlock-pw').select();
    await sleep(Math.min(8000, 500 * 2 ** failures)); /* slows guessing in this tab */
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

$('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('setup-msg');
  const token = $('setup-token').value.trim();
  const pw = $('setup-pw').value;
  if (!token) return (msg.textContent = 'Paste the GitHub token first.');
  if (pw.length < 14) return (msg.textContent = 'Use at least 14 characters for the password.');
  if (pw !== $('setup-pw2').value) return (msg.textContent = "The two passwords don't match.");
  const btn = e.submitter;
  btn.disabled = true;
  try {
    if (DEMO) { await sleep(600); msg.textContent = 'Preview: nothing was saved.'; return; }
    state.token = token;
    msg.textContent = 'Checking the token…';
    const repo = await gh(`/repos/${REPO}`);
    if (!repo.permissions?.push) throw new Error('this token can read the repo but not write to it (needs Contents: Read and write).');
    msg.textContent = 'Encrypting…';
    const sealed = await encryptToken(token, pw);
    await commitFiles([{ path: VAULT, base64: b64.fromText(JSON.stringify(sealed, null, 2) + '\n') }],
      'Admin: update encrypted token');
    vault = sealed;
    e.target.reset();
    history.replaceState(null, '', location.pathname);
    await openApp();
    toast('Saved. Next time, unlock with your password.', 'ok');
  } catch (err) {
    state.token = null;
    msg.textContent = `Couldn't save: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

$('lock').addEventListener('click', () => {
  if (state.changes && !confirm('You have unpublished changes. Lock anyway and lose them?')) return;
  state.changes = 0;
  location.reload();
});

window.addEventListener('beforeunload', e => { if (state.changes) e.preventDefault(); });

/* ---------- load ---------- */

async function loadProjects() {
  $('bin').replaceChildren(make('p', 'bin-loading', 'Loading projects…'));
  try {
    for (const [kind, path] of Object.entries(FILES)) {
      const { text, sha } = await readRepoFile(path);
      const [header = BASE_COLUMNS, ...rows] = parseCsv(text);
      state.files[kind] = { header: header.map(h => h.trim()), sha };
      state.rows[kind] = rows.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
    }
  } catch (err) {
    $('bin').replaceChildren(make('p', 'bin-loading', `Couldn't load projects: ${err.message}`));
    return;
  }
  const [yt, social] = await Promise.allSettled([
    fetch('../data/youtube.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('../data/social.json', { cache: 'no-store' }).then(r => r.json()),
  ]);
  state.live.yt = yt.status === 'fulfilled' ? (yt.value.videos || {}) : {};
  state.live.tiktok = social.status === 'fulfilled' ? (social.value.tiktok || {}) : {};
  fillClients();
  setChanges(0);

  /* Links already in the CSVs: clean them too, as one change to publish */
  let cleaned = 0;
  for (const r of Object.values(state.rows).flat()) {
    for (const col of LINK_FIELDS) {
      if (!r[col]) continue;
      const clean = cleanLink(r[col]);
      if (clean !== r[col]) { r[col] = clean; cleaned += 1; r._status ||= 'Cleaned'; }
    }
  }
  if (cleaned) {
    setChanges(1);
    toast(`Removed tracking from ${cleaned} saved link${cleaned === 1 ? '' : 's'}. Publish to save that.`, 'ok');
  }
  renderBin();
}

function fillClients() {
  const names = new Set();
  Object.values(state.rows).flat().forEach(r => r.Client && names.add(r.Client));
  $('clients').replaceChildren(...[...names].sort().map(n => Object.assign(make('option'), { value: n })));
}

function setChanges(n) {
  state.changes = n;
  $('publish').disabled = !n;
  $('publish-label').textContent = n ? `Publish ${n} change${n === 1 ? '' : 's'}` : 'Up to date';
  $('publish').classList.toggle('has-changes', !!n);
}

/* ---------- bin ---------- */

function rowViews(r) {
  const yt = Number(state.live.yt[youtubeId(r.Link)]?.viewCount) || 0;
  const tt = Number(state.live.tiktok[r['TikTok Link']]) || Number(r['TikTok Views']) || 0;
  const ig = Number(r['Instagram Views']) || 0;
  return yt + tt + ig;
}

function thumbFor(r) {
  if (r.Thumbnail) {
    const pending = state.thumbs.find(t => t.path === r.Thumbnail);
    if (pending) return pending.url;
    if (!r.Thumbnail.includes('://')) return `../${r.Thumbnail}`;
    return r.Thumbnail;
  }
  const id = youtubeId(r.Link);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : 'data:,';
}

/* _title / _channel: what YouTube said when it was added here (not saved) */
function titleFor(r) {
  return r['Video Name'] || state.live.yt[youtubeId(r.Link)]?.title || r._title || 'YouTube video';
}

const viewsText = n => `${shortCount(n)} view${n === 1 ? '' : 's'}`;

function renderBin() {
  const q = $('search').value.trim().toLowerCase();
  for (const kind of ['short', 'long']) $(`n-${kind}`).textContent = state.rows[kind].length;
  const bin = $('bin');
  bin.className = `bin bin--${state.tab}`;
  bin.replaceChildren();

  const add = make('button', 'tile tile--add');
  add.type = 'button';
  add.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  add.append(make('span', null, state.tab === 'short' ? 'Add a Short' : 'Add a video'), make('kbd', null, 'N'));
  add.addEventListener('click', () => openDrawer(null));
  bin.appendChild(add);

  /* Newest (end of the CSV) first, so what you just added is next to Add */
  const rows = state.rows[state.tab].map((r, index) => ({ r, index })).reverse();
  let shown = 0;
  for (const { r, index } of rows) {
    const title = titleFor(r);
    if (q && !`${title} ${r.Client}`.toLowerCase().includes(q)) continue;
    shown += 1;

    const tile = make('button', 'tile' + (r.Link ? '' : ' tile--hidden'));
    tile.type = 'button';
    tile.setAttribute('aria-label', `Edit ${title}`);
    tile.addEventListener('click', () => openDrawer({ kind: state.tab, index }));

    const img = make('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = thumbFor(r);
    img.onerror = () => { img.onerror = null; img.src = 'data:,'; };

    const top = make('span', 'tile-top');
    if (r._status) top.append(make('span', 'chip chip--gold', r._status));
    for (const tag of [r.Badge, r.Format, !r.Link && 'Hidden'].filter(Boolean)) top.append(make('span', 'chip', tag));

    const info = make('span', 'tile-info');
    info.append(make('strong', null, title));
    const views = rowViews(r);
    info.append(make('span', null, [r.Client || r._channel || 'No client', r['Views Text'] || (views ? viewsText(views) : '')].filter(Boolean).join(' · ')));

    tile.append(img, top, info);
    bin.appendChild(tile);
  }
  if (q && !shown) bin.appendChild(make('p', 'bin-empty', `Nothing matches “${$('search').value.trim()}”.`));
}

document.querySelectorAll('[data-tab]').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  renderBin();
}
$('search').addEventListener('input', renderBin);

/* ---------- drawer ---------- */

const form = $('form');
const kindOf = () => form.elements.kind.value;
let lastFocus = null;
let lookupSeq = 0;
let lookedUp = null;
let lastMeta = null;

function openDrawer(target) {
  lastFocus = document.activeElement;
  form.reset();
  state.editing = target;
  lookedUp = null;
  $('thumb').value = '';
  $('drop-text').textContent = 'Custom thumbnail: drop an image or click';
  $('dupe').hidden = true;

  if (target) {
    const r = state.rows[target.kind][target.index];
    for (const el of form.elements) {
      if (el.name && el.name in r && el.type !== 'radio' && el.type !== 'file') el.value = r[el.name];
    }
    form.elements.kind.value = target.kind === 'long' ? 'long' : ((r.Format || '').toLowerCase() === 'square' ? 'square' : 'short');
    if (r.Thumbnail) $('drop-text').textContent = `${r.Thumbnail.split('/').pop()} · drop a new one to replace`;
    $('drawer-title').textContent = 'Edit project';
    $('save').textContent = 'Save';
    $('delete').hidden = false;
  } else {
    form.elements.kind.value = state.tab === 'long' ? 'long' : 'short';
    $('drawer-title').textContent = 'New project';
    $('save').textContent = 'Add to bin';
    $('delete').hidden = true;
  }
  lookupYouTube();

  $('scrim').hidden = false;
  $('drawer').hidden = false;
  requestAnimationFrame(() => document.body.classList.add('drawer-open'));
  $('drawer').querySelector('.drawer-body').scrollTop = 0;
  setTimeout(() => (target ? $('save') : $('link')).focus({ preventScroll: true }), 60);
}

function closeDrawer() {
  document.body.classList.remove('drawer-open');
  setTimeout(() => { $('drawer').hidden = true; $('scrim').hidden = true; }, 200);
  state.editing = null;
  /* The bin may have been redrawn: fall back to the Add tile */
  (lastFocus?.isConnected ? lastFocus : document.querySelector('.tile--add'))?.focus();
}

$('close').addEventListener('click', closeDrawer);
$('cancel').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer();
  if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && $('drawer').hidden && !$('app').hidden
      && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); openDrawer(null); }
});

/* Keep Tab inside the open drawer */
$('drawer').addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const items = [...$('drawer').querySelectorAll('button:not([hidden]):not(:disabled), input:not([type=hidden]):not([type=radio]), input[type=radio]:checked, [href]')]
    .filter(el => el.offsetParent !== null || el.type === 'file');
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

$('delete').addEventListener('click', () => {
  const { kind, index } = state.editing || {};
  const r = state.rows[kind]?.[index];
  if (!r || !confirm(`Delete “${titleFor(r)}”? It leaves the site when you publish.`)) return;
  state.rows[kind].splice(index, 1);
  setChanges(state.changes + 1);
  closeDrawer();
  renderBin();
  toast('Deleted. Publish to take it off the site.', 'ok');
});

/* ---------- YouTube lookup ---------- */

function setPreview(img, title, meta, empty) {
  $('preview').classList.toggle('is-empty', empty);
  $('preview-img').src = img || 'data:,';
  $('preview-title').textContent = title;
  $('preview-meta').textContent = meta;
}

async function lookupYouTube() {
  const link = $('link').value.trim();
  const id = youtubeId(link);
  $('preview').classList.toggle('is-tall', kindOf() !== 'long');
  if (id && id === lookedUp) return;
  lookedUp = id;
  const seq = ++lookupSeq;
  $('dupe').hidden = true;
  if (!id) {
    setPreview(null, 'Paste a YouTube link', link ? "That doesn't look like a YouTube video link." : 'The title, channel and thumbnail fill in by themselves.', true);
    $('name').placeholder = 'YouTube title';
    $('client').placeholder = 'YouTube channel';
    return;
  }

  for (const kind of ['short', 'long']) {
    state.rows[kind].forEach((r, i) => {
      if (youtubeId(r.Link) === id && !(state.editing?.kind === kind && state.editing.index === i)) {
        $('dupe').textContent = `Already in ${kind === 'short' ? 'Shorts' : 'Long form'}: ${titleFor(r)}`;
        $('dupe').hidden = false;
      }
    });
  }
  if (!state.editing && link.includes('/shorts/') && kindOf() === 'long') {
    form.elements.kind.value = 'short';
    $('preview').classList.add('is-tall');
  }

  const known = state.live.yt[id];
  const img = $('thumb').value ? thumbFor({ Thumbnail: $('thumb').value }) : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  setPreview(img, known?.title || 'Looking it up…', '', false);
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    if (!res.ok) throw new Error(res.status);
    const meta = await res.json();
    if (seq !== lookupSeq) return;
    const views = known?.viewCount;
    setPreview(img, meta.title, meta.author_name + (views ? ` · ${viewsText(views)} on YouTube` : ''), false);
    lastMeta = { id, title: meta.title, channel: meta.author_name };
    $('name').placeholder = meta.title;
    $('client').placeholder = meta.author_name;
  } catch {
    if (seq === lookupSeq) setPreview(img, "Couldn't look this video up", 'It may be private or deleted. You can still add it.', false);
  }
}

/* Clean every link field as soon as a link is pasted, and when leaving it */
for (const name of LINK_FIELDS) {
  const input = form.elements[name];
  const tidy = () => {
    const clean = cleanLink(input.value);
    if (clean !== input.value.trim()) input.value = clean;
  };
  input.addEventListener('paste', () => setTimeout(() => { tidy(); input.dispatchEvent(new Event('input')); }, 0));
  input.addEventListener('change', tidy);
}

let lookupTimer = 0;
$('link').addEventListener('input', () => { clearTimeout(lookupTimer); lookupTimer = setTimeout(lookupYouTube, 300); });
$('link').addEventListener('change', lookupYouTube);
form.addEventListener('change', e => {
  if (e.target.name === 'kind') $('preview').classList.toggle('is-tall', kindOf() !== 'long');
});

function searchTerms() {
  const id = youtubeId($('link').value);
  const title = $('name').value || state.live.yt[id]?.title || (lookedUp ? $('preview-title').textContent : '');
  return `${$('client').value || ''} ${title}`.replace(/\s+/g, ' ').trim();
}
$('tt-find').addEventListener('click', () =>
  window.open(`https://www.tiktok.com/search?q=${encodeURIComponent(searchTerms())}`, '_blank', 'noopener'));
$('ig-find').addEventListener('click', () =>
  window.open(`https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(searchTerms())}`, '_blank', 'noopener'));

/* ---------- thumbnail ---------- */

/* Resized to max 1080px, saved as WebP (JPEG where the browser can't),
   named from the video title in lowercase-with-hyphens */
async function takeThumb(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Use a PNG, JPG or WebP image.', 'error');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1080 / Math.max(bmp.width, bmp.height));
  const canvas = Object.assign(make('canvas'), { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  let blob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.85));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.88));
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';

  const id = youtubeId($('link').value);
  const base = slug($('name').value || state.live.yt[id]?.title || (lookedUp ? $('preview-title').textContent : '') || file.name.replace(/\.\w+$/, ''));
  const taken = new Set([...Object.values(state.rows).flat().map(r => r.Thumbnail), ...state.thumbs.map(t => t.path)]);
  let path = `images/thumb/${base}.${ext}`;
  for (let n = 2; taken.has(path); n++) path = `images/thumb/${base}-${n}.${ext}`;

  const base64 = b64.fromBytes(new Uint8Array(await blob.arrayBuffer()));
  state.thumbs = state.thumbs.filter(t => t.path !== $('thumb').value);
  state.thumbs.push({ path, base64, url: URL.createObjectURL(blob) });
  $('thumb').value = path;
  $('drop-text').textContent = `${file.name} · uploads when you publish`;
  $('preview-img').src = state.thumbs.at(-1).url;
  $('preview').classList.remove('is-empty');
}
$('thumb-file').addEventListener('change', e => takeThumb(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); takeThumb(e.dataTransfer.files[0]); });

/* ---------- save to bin ---------- */

form.addEventListener('submit', e => {
  e.preventDefault();
  for (const name of LINK_FIELDS) form.elements[name].value = cleanLink(form.elements[name].value);
  const link = $('link').value.trim();
  if (!youtubeId(link) && !/^https:\/\/.+\.(mp4|webm)(\?|$)/i.test(link)) {
    $('link').focus();
    return toast('Paste a YouTube link first.', 'error');
  }

  const row = {};
  for (const el of form.elements) {
    if (el.name && el.type !== 'radio' && el.type !== 'file') row[el.name] = el.value.trim();
  }
  for (const col of ['TikTok Views', 'Instagram Views']) {
    const n = parseCount(row[col]);
    if (n === null) return toast(`${col}: use a number like 86000, 86K or 1.2M.`, 'error');
    row[col] = n;
  }
  for (const col of ['TikTok Link', 'Instagram Link']) {
    if (row[col] && !/^https:\/\//.test(row[col])) return toast(`${col}: paste the full https:// link.`, 'error');
  }

  const kind = kindOf() === 'long' ? 'long' : 'short';
  row.Format = kindOf() === 'square' ? 'Square' : '';

  if (state.editing) {
    const { kind: from, index } = state.editing;
    const old = state.rows[from][index];
    const merged = { ...old, ...row, _status: old._status === 'New' ? 'New' : 'Edited' };
    if (from === kind) state.rows[kind][index] = merged;
    else { state.rows[from].splice(index, 1); state.rows[kind].push(merged); }
    toast('Saved to the bin. Publish when you’re done.', 'ok');
  } else {
    const meta = lastMeta?.id === youtubeId(link) ? lastMeta : null;
    state.rows[kind].push({ ...row, _status: 'New', _title: meta?.title, _channel: meta?.channel });
    toast('Added to the bin. Publish when you’re done.', 'ok');
  }
  setChanges(state.changes + 1);
  fillClients();
  setTab(kind);
  closeDrawer();
});

/* ---------- publish ---------- */

$('publish').addEventListener('click', async () => {
  const btn = $('publish');
  btn.disabled = true;
  $('publish-label').textContent = 'Publishing…';
  try {
    if (DEMO) {
      await sleep(900);
    } else {
      /* Stop if the CSVs changed on GitHub after this page loaded them */
      for (const [kind, path] of Object.entries(FILES)) {
        const now = await readRepoFile(path);
        if (now.sha !== state.files[kind].sha) {
          throw new Error(`${path} changed on GitHub since you opened this page. Reload and make your changes again.`);
        }
      }
      const files = Object.entries(FILES).map(([kind, path]) =>
        ({ path, base64: b64.fromText(toCsv(headerFor(kind), state.rows[kind])) }));
      const used = new Set(Object.values(state.rows).flat().map(r => r.Thumbnail));
      files.push(...state.thumbs.filter(t => used.has(t.path)));
      await commitFiles(files, 'Projects: update from admin page');
      for (const kind of Object.keys(FILES)) {
        state.files[kind].sha = (await readRepoFile(FILES[kind])).sha;
        state.files[kind].header = headerFor(kind);
      }
    }
    state.thumbs = [];
    Object.values(state.rows).flat().forEach(r => { delete r._status; });
    setChanges(0);
    renderBin();
    toast(DEMO ? 'Preview: nothing was published.' : 'Published. The site updates in about 2 minutes.', 'ok');
  } catch (err) {
    setChanges(state.changes);
    toast(`Couldn't publish: ${err.message}`, 'error');
  }
});

/* Rebuild without changes (fresh views). Needs the token's Actions permission. */
$('refresh').addEventListener('click', async () => {
  if (DEMO) return toast('Preview: nothing was refreshed.', 'ok');
  try {
    await gh(`/repos/${REPO}/actions/workflows/deploy.yml/dispatches`, { method: 'POST', body: { ref: BRANCH } });
    toast('Refreshing. New view counts are live in about 2 minutes.', 'ok');
  } catch (err) {
    toast(err.status === 403
      ? 'This token can’t start rebuilds. Add “Actions: Read and write” to it on GitHub, or wait for the daily refresh.'
      : `Couldn't refresh: ${err.message}`, 'error');
  }
});

start();
