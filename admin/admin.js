/* Admin page for the work cards (nxrnt.com/admin/).

   How it works
   - admin/vault.json holds a GitHub fine-grained token, encrypted with your
     password: PBKDF2-SHA256 (600,000 rounds) → AES-256-GCM, via the
     browser's Web Crypto. The password and the plain token never leave this
     tab and are never stored; locking or reloading forgets them.
   - Projects are read from data/projects/*.csv on GitHub (main branch).
     Edits wait here until Publish, which writes every changed file in one
     commit (Git Data API). That push runs the deploy, which fetches YouTube
     and TikTok views and publishes the site.
   - The site ignores the extra "TikTok Link" / "Instagram Link" columns;
     scripts/fetch-tiktok.py reads TikTok Link at deploy time. */

'use strict';

const REPO   = 'Nxrnt/Nxrnt.github.io';
const BRANCH = 'main';
const FILES  = { short: 'data/projects/shorts.csv', long: 'data/projects/long.csv' };
const VAULT  = 'admin/vault.json';
const BASE_COLUMNS  = ['Client', 'Video Name', 'Link', 'Instagram Views', 'TikTok Views', 'Badge',
                       'Format', 'Thumbnail', 'Views Text'];
const EXTRA_COLUMNS = ['TikTok Link', 'Instagram Link'];
const KDF_ROUNDS = 600000;

const $ = id => document.getElementById(id);
const state = {
  token: null,
  files: {},        /* kind → { header, rows, sha } as loaded */
  rows:  { short: [], long: [] },
  thumbs: [],       /* { path, base64 } waiting to be published */
  dirty: false,
  tab: 'short',
  editing: null,    /* { kind, index } */
  live: { yt: {}, tiktok: {} },
};

/* ---------- small helpers ---------- */

function status(text, kind = '') {
  const el = $('status');
  el.textContent = text || '';
  el.className = 'status' + (kind ? ' ' + kind : '');
}

const b64 = {
  fromBytes: bytes => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); },
  toBytes: str => Uint8Array.from(atob(str), c => c.charCodeAt(0)),
  fromText: text => b64.fromBytes(new TextEncoder().encode(text)),
  toText: str => new TextDecoder().decode(b64.toBytes(str.replace(/\s/g, ''))),
};

/* "86K" → 86000, "1.2M" → 1200000, "235,000" → 235000, "" → "" */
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

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'thumb';
}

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
  $('bar-actions').hidden = screen !== 'app';
}

let vault = null;
let failures = 0;

async function start() {
  if (!crypto?.subtle) { status('This page needs a secure (https) connection.', 'error'); return; }
  try {
    const res = await fetch('vault.json', { cache: 'no-store' });
    vault = res.ok ? await res.json() : null;
  } catch { vault = null; }
  const wantSetup = new URLSearchParams(location.search).has('setup');
  show(vault && !wantSetup ? 'unlock' : 'setup');
  if (!vault) status('No vault yet: set up a token and password first.');
}

$('unlock-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter;
  btn.disabled = true;
  status('Unlocking…');
  try {
    state.token = await decryptToken(vault, $('unlock-pw').value);
    $('unlock-pw').value = '';
    failures = 0;
    status('');
    await loadProjects();
    show('app');
  } catch (err) {
    state.token = null;
    failures += 1;
    status(err.status ? `GitHub said ${err.message}. The token may have expired: set up again.`
                      : 'Wrong password.', 'error');
    await new Promise(r => setTimeout(r, Math.min(8000, 500 * 2 ** failures))); /* slows guessing in this tab */
  } finally {
    btn.disabled = false;
  }
});

$('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const token = $('setup-token').value.trim();
  const pw = $('setup-pw').value;
  if (pw.length < 14) return status('Use at least 14 characters.', 'error');
  if (pw !== $('setup-pw2').value) return status("The passwords don't match.", 'error');
  const btn = e.submitter;
  btn.disabled = true;
  try {
    state.token = token;
    status('Checking the token…');
    const repo = await gh(`/repos/${REPO}`);
    if (!repo.permissions?.push) throw new Error('This token can read the repo but not write to it (Contents: Read and write).');
    status('Encrypting…');
    const sealed = await encryptToken(token, pw);
    await commitFiles([{ path: VAULT, base64: b64.fromText(JSON.stringify(sealed, null, 2) + '\n') }],
      'Admin: update encrypted token');
    vault = sealed;
    $('setup-form').reset();
    status('Saved. The page is unlocked; next time use your password.', 'ok');
    history.replaceState(null, '', location.pathname);
    await loadProjects();
    show('app');
  } catch (err) {
    state.token = null;
    status(`Couldn't save: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('lock').addEventListener('click', () => {
  if (state.dirty && !confirm('You have unpublished changes. Lock anyway and lose them?')) return;
  location.reload();
});

window.addEventListener('beforeunload', e => { if (state.dirty) e.preventDefault(); });

/* ---------- load ---------- */

async function loadProjects() {
  status('Loading projects from GitHub…');
  for (const [kind, path] of Object.entries(FILES)) {
    const { text, sha } = await readRepoFile(path);
    const [header = BASE_COLUMNS, ...rows] = parseCsv(text);
    state.files[kind] = { header: header.map(h => h.trim()), sha };
    state.rows[kind] = rows.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
  }
  /* Live counts for the list (may be missing locally) */
  const [yt, social] = await Promise.allSettled([
    fetch('../data/youtube.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('../data/social.json', { cache: 'no-store' }).then(r => r.json()),
  ]);
  state.live.yt = yt.status === 'fulfilled' ? (yt.value.videos || {}) : {};
  state.live.tiktok = social.status === 'fulfilled' ? (social.value.tiktok || {}) : {};
  fillClients();
  setDirty(false);
  renderList();
  status('');
}

function fillClients() {
  const names = new Set();
  Object.values(state.rows).flat().forEach(r => r.Client && names.add(r.Client));
  $('clients').replaceChildren(...[...names].sort().map(n => Object.assign(document.createElement('option'), { value: n })));
}

/* ---------- list ---------- */

let changes = 0;
function setDirty(on) {
  changes = on ? changes + 1 : 0;
  state.dirty = on;
  $('publish').disabled = !on;
  $('publish').textContent = on ? `Publish ${changes} change${changes === 1 ? '' : 's'}` : 'Publish';
  $('pending').textContent = on ? 'Not live yet' : '';
}

function rowViews(r) {
  const id = youtubeId(r.Link);
  const yt = Number(state.live.yt[id]?.viewCount) || 0;
  const tt = Number(state.live.tiktok[r['TikTok Link']]) || Number(r['TikTok Views']) || 0;
  const ig = Number(r['Instagram Views']) || 0;
  return { yt, tt, ig, total: yt + tt + ig };
}

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  for (const kind of ['short', 'long']) $(`n-${kind}`).textContent = state.rows[kind].length;
  const list = $('rows');
  list.replaceChildren();
  state.rows[state.tab].forEach((r, index) => {
    const id = youtubeId(r.Link);
    const title = r['Video Name'] || state.live.yt[id]?.title || '(YouTube title)';
    if (q && !`${title} ${r.Client}`.toLowerCase().includes(q)) return;

    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'row' + (r.Link ? '' : ' row--skipped')
      + (state.editing?.kind === state.tab && state.editing.index === index ? ' is-editing' : '');
    row.addEventListener('click', () => startEdit(state.tab, index));
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = r.Thumbnail && !r.Thumbnail.includes('://') ? `../${r.Thumbnail}`
      : (id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : 'data:,');
    const info = document.createElement('span');
    info.className = 'row-info';
    const t = document.createElement('strong');
    t.textContent = title;
    const meta = document.createElement('span');
    const v = rowViews(r);
    meta.textContent = [r.Client || 'No client', v.total ? `${shortCount(v.total)} views` : '']
      .filter(Boolean).join(' · ');
    info.append(t, meta);
    const tags = document.createElement('span');
    tags.className = 'row-tags';
    for (const tag of [r.Badge, r.Format, !r.Link && 'Hidden'].filter(Boolean)) {
      tags.appendChild(Object.assign(document.createElement('span'), { className: 'tag', textContent: tag }));
    }
    row.append(img, info, tags);
    li.appendChild(row);
    list.appendChild(li);
  });
  if (!list.children.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = q ? 'Nothing matches that search.' : 'No projects here yet.';
    list.appendChild(li);
  }
}

document.querySelectorAll('[data-tab]').forEach(btn => btn.addEventListener('click', () => {
  state.tab = btn.dataset.tab;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
  renderList();
}));
$('search').addEventListener('input', renderList);

/* ---------- form ---------- */

const form = $('form');
const kindOf = () => form.elements.kind.value;

function resetForm() {
  form.reset();
  state.editing = null;
  lookedUp = null;
  $('thumb').value = '';
  $('drop-text').textContent = "Drop an image, or leave blank for YouTube's";
  clearPreview();
  $('form-title').textContent = 'Add a project';
  $('save').textContent = 'Add project';
  $('cancel').hidden = true;
  $('delete').hidden = true;
  $('more').open = false;
  updateMoreHint();
  if (typeof renderList === 'function' && state.rows) renderList();
}

/* Open "More options" by itself when the project already uses one of them */
function updateMoreHint() {
  const used = [];
  if ($('name').value) used.push('name');
  if ($('tt-link').value || $('tt-views').value) used.push('TikTok');
  if ($('ig-link').value || $('ig-views').value) used.push('Instagram');
  if ($('thumb').value) used.push('thumbnail');
  if (form.elements.Badge.value || form.elements['Views Text'].value) used.push('badge');
  $('more-hint').textContent = used.length ? `Set: ${used.join(', ')}` : 'TikTok, Instagram, thumbnail…';
  return used.length > 0;
}
form.addEventListener('input', updateMoreHint);

function startEdit(kind, index) {
  const r = state.rows[kind][index];
  resetForm();
  state.editing = { kind, index };
  for (const el of form.elements) {
    if (el.name && el.name in r && el.type !== 'radio' && el.type !== 'file') el.value = r[el.name];
  }
  form.elements.kind.value = kind === 'long' ? 'long' : (r.Format.toLowerCase() === 'square' ? 'square' : 'short');
  if (r.Thumbnail) $('drop-text').textContent = `${r.Thumbnail.split('/').pop()} (drop a new one to replace it)`;
  $('form-title').textContent = 'Edit project';
  $('save').textContent = 'Save changes';
  $('cancel').hidden = false;
  $('delete').hidden = false;
  $('more').open = updateMoreHint();
  renderList();
  lookupYouTube();
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('cancel').addEventListener('click', resetForm);

$('delete').addEventListener('click', () => {
  const { kind, index } = state.editing || {};
  const r = state.rows[kind]?.[index];
  if (!r) return;
  const title = r['Video Name'] || state.live.yt[youtubeId(r.Link)]?.title || 'this project';
  if (!confirm(`Delete "${title}"? It goes from the site when you publish.`)) return;
  state.rows[kind].splice(index, 1);
  resetForm();
  setDirty(true);
  status('Deleted. Publish to remove it from the site.', 'ok');
})

function clearPreview() {
  $('preview').classList.add('is-empty');
  $('preview-img').src = 'data:,';
  $('preview-title').textContent = 'The video shows up here';
  $('preview-meta').textContent = '';
  $('dupe').hidden = true;
  $('name').placeholder = 'Blank: YouTube title';
  $('client').placeholder = 'Blank: YouTube channel';
}

let lookupSeq = 0;
let lookedUp = null;
async function lookupYouTube() {
  const link = $('link').value.trim();
  const id = youtubeId(link);
  /* Same video as last time: nothing to redo (and no layout jump on blur) */
  if (id && id === lookedUp) return;
  lookedUp = id;
  const seq = ++lookupSeq;
  $('dupe').hidden = true;
  if (!id) { clearPreview(); return; }

  /* Same video already listed? */
  for (const kind of ['short', 'long']) {
    state.rows[kind].forEach((r, i) => {
      if (youtubeId(r.Link) === id && !(state.editing?.kind === kind && state.editing.index === i)) {
        $('dupe').textContent = `Already in ${kind === 'short' ? 'Shorts' : 'Long form'}${r['Video Name'] ? `: ${r['Video Name']}` : ''}.`;
        $('dupe').hidden = false;
      }
    });
  }
  if (!state.editing && link.includes('/shorts/') && kindOf() === 'long') form.elements.kind.value = 'short';

  $('preview-img').src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  $('preview-title').textContent = state.live.yt[id]?.title || 'Looking up…';
  $('preview-meta').textContent = '';
  $('preview').classList.remove('is-empty');
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    if (!res.ok) throw new Error(res.status);
    const meta = await res.json();
    if (seq !== lookupSeq) return;
    $('preview-title').textContent = meta.title;
    const views = state.live.yt[id]?.viewCount;
    $('preview-meta').textContent = meta.author_name + (views ? ` · ${shortCount(views)} YouTube views` : '');
    $('name').placeholder = `Blank: ${meta.title}`;
    $('client').placeholder = `Blank: ${meta.author_name}`;
  } catch {
    if (seq === lookupSeq) $('preview-title').textContent = "Couldn't look this video up (private or deleted?)";
  }
}
/* Looked up as you paste or type, so the preview is there before you click Add */
let lookupTimer = 0;
$('link').addEventListener('input', () => { clearTimeout(lookupTimer); lookupTimer = setTimeout(lookupYouTube, 300); });
$('link').addEventListener('change', lookupYouTube);

/* Find on TikTok / Instagram: opens their search in a new tab */
function searchTerms() {
  const id = youtubeId($('link').value);
  const title = $('name').value || state.live.yt[id]?.title || $('preview-title').textContent || '';
  const who = $('client').value || '';
  return `${who} ${title}`.replace(/\s+/g, ' ').trim();
}
$('tt-find').addEventListener('click', () =>
  window.open(`https://www.tiktok.com/search?q=${encodeURIComponent(searchTerms())}`, '_blank', 'noopener'));
$('ig-find').addEventListener('click', () =>
  window.open(`https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(searchTerms())}`, '_blank', 'noopener'));

/* Thumbnail: resized to max 1080px and saved as WebP (JPEG where the browser
   can't make WebP), named from the video title in lowercase-with-hyphens */
async function takeThumb(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return status('Use a PNG, JPG or WebP image.', 'error');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1080 / Math.max(bmp.width, bmp.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  let blob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.85));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.88));
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';

  const base = slug($('name').value || state.live.yt[youtubeId($('link').value)]?.title || file.name.replace(/\.\w+$/, ''));
  const taken = new Set([...Object.values(state.rows).flat().map(r => r.Thumbnail), ...state.thumbs.map(t => t.path)]);
  let path = `images/thumb/${base}.${ext}`;
  for (let n = 2; taken.has(path); n++) path = `images/thumb/${base}-${n}.${ext}`;

  const base64 = b64.fromBytes(new Uint8Array(await blob.arrayBuffer()));
  state.thumbs = state.thumbs.filter(t => t.path !== $('thumb').value);
  state.thumbs.push({ path, base64 });
  $('thumb').value = path;
  $('drop-text').textContent = `${file.name} ✓ uploads when you publish`;
  updateMoreHint();
}
$('thumb-file').addEventListener('change', e => takeThumb(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); takeThumb(e.dataTransfer.files[0]); });

form.addEventListener('submit', e => {
  e.preventDefault();
  const link = $('link').value.trim();
  if (!youtubeId(link) && !/\.(mp4|webm)(\?|$)/i.test(link)) return status('Paste a YouTube link (or a video file link).', 'error');

  const row = {};
  for (const el of form.elements) {
    if (el.name && el.type !== 'radio' && el.type !== 'file') row[el.name] = el.value.trim();
  }
  for (const col of ['TikTok Views', 'Instagram Views']) {
    const n = parseCount(row[col]);
    if (n === null) return status(`${col}: use a number like 86000, 86K or 1.2M.`, 'error');
    row[col] = n;
  }
  for (const col of ['TikTok Link', 'Instagram Link']) {
    if (row[col] && !/^https:\/\//.test(row[col])) return status(`${col}: paste the full https:// link.`, 'error');
  }

  const kind = kindOf() === 'long' ? 'long' : 'short';
  row.Format = kindOf() === 'square' ? 'Square' : '';

  if (state.editing) {
    const { kind: from, index } = state.editing;
    const merged = { ...state.rows[from][index], ...row };
    if (from === kind) state.rows[kind][index] = merged;      /* stays in place */
    else { state.rows[from].splice(index, 1); state.rows[kind].push(merged); }
    status('Saved. Publish when you\'re done to put it on the site.', 'ok');
  } else {
    state.rows[kind].push(row);
    status('Added. Publish when you\'re done to put it on the site.', 'ok');
  }
  state.tab = kind;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === kind)));
  setDirty(true);
  fillClients();
  resetForm();
  renderList();
});

/* ---------- publish ---------- */

$('publish').addEventListener('click', async () => {
  const btn = $('publish');
  btn.disabled = true;
  status('Publishing…');
  try {
    /* Stop if the CSVs changed on GitHub after this page loaded them */
    for (const [kind, path] of Object.entries(FILES)) {
      const now = await readRepoFile(path);
      if (now.sha !== state.files[kind].sha) {
        throw new Error(`${path} changed on GitHub since you opened this page. Copy your changes, reload, and add them again.`);
      }
    }
    const files = Object.entries(FILES).map(([kind, path]) =>
      ({ path, base64: b64.fromText(toCsv(headerFor(kind), state.rows[kind])) }));
    const used = new Set(Object.values(state.rows).flat().map(r => r.Thumbnail));
    files.push(...state.thumbs.filter(t => used.has(t.path)));

    const sha = await commitFiles(files, 'Projects: update from admin page');
    state.thumbs = [];
    for (const kind of Object.keys(FILES)) {
      state.files[kind].sha = (await readRepoFile(FILES[kind])).sha;
      state.files[kind].header = headerFor(kind);
    }
    setDirty(false);
    status(`Published (${sha.slice(0, 7)}). The site updates in about 2 minutes, with fresh YouTube and TikTok views.`, 'ok');
  } catch (err) {
    status(`Couldn't publish: ${err.message}`, 'error');
    btn.disabled = false;
  }
});

/* Rebuild without changes (fresh views). Needs the token's Actions permission. */
$('refresh').addEventListener('click', async () => {
  try {
    await gh(`/repos/${REPO}/actions/workflows/deploy.yml/dispatches`, { method: 'POST', body: { ref: BRANCH } });
    status('Rebuild started. Fresh views will be live in about 2 minutes.', 'ok');
  } catch (err) {
    status(err.status === 403
      ? 'This token has no Actions permission. Add "Actions: Read and write" to it on GitHub, or just wait for the daily rebuild.'
      : `Couldn't start a rebuild: ${err.message}`, 'error');
  }
});

start();
