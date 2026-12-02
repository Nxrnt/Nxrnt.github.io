/* =====================================================
   EDITORNIXIE — main.js
   ===================================================== */

/* API key is never hardcoded here.
   Locally: copy config.example.js → config.js and add your key.
   On GitHub: set a repository secret named YT_API_KEY — the deploy
   workflow injects it into config.js at build time. */
function getApiKey() {
  return window.YT_CONFIG?.apiKey || '';
}


/* =====================================================
   YOUTUBE API
   ===================================================== */

function parseChannelUrl(url) {
  try {
    const path = new URL(url).pathname;
    const handle = path.match(/^\/@([\w-]+)/);
    const chId   = path.match(/^\/channel\/(UC[\w-]+)/);
    const legacy = path.match(/^\/(?:c|user)\/([\w-]+)/);
    if (handle) return { param: 'forHandle',   value: '@' + handle[1] };
    if (chId)   return { param: 'id',          value: chId[1] };
    if (legacy) return { param: 'forUsername', value: legacy[1] };
  } catch {}
  return null;
}

function formatSubs(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M subs';
  if (n >= 1_000)     return Math.round(n / 1_000) + 'K subs';
  return n + ' subs';
}

async function fetchChannel(url) {
  const apiKey = getApiKey();
  if (!apiKey) return null;

  const parsed = parseChannelUrl(url);
  if (!parsed) return null;

  const endpoint =
    `https://www.googleapis.com/youtube/v3/channels` +
    `?part=snippet,statistics` +
    `&${parsed.param}=${encodeURIComponent(parsed.value)}` +
    `&key=${apiKey}`;

  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`API ${res.status}`);

  const data = await res.json();
  if (!data.items?.length) return null;

  const ch     = data.items[0];
  const thumbs = ch.snippet.thumbnails;
  return {
    name:   ch.snippet.title,
    handle: ch.snippet.customUrl || url,
    subs:   ch.statistics.hiddenSubscriberCount
              ? null
              : formatSubs(+ch.statistics.subscriberCount),
    pfp:    (thumbs.medium || thumbs.default)?.url ?? null,
    link:   url,
  };
}

/* localStorage cache — 24 hours */
const CACHE_KEY = 'nx_clients_v1';
const CACHE_TTL = 24 * 60 * 60 * 1000;

function readCache() {
  try {
    const { ts, data } = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    return (ts && Date.now() - ts < CACHE_TTL) ? data : null;
  } catch { return null; }
}

function writeCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data }));
  } catch {}
}


/* =====================================================
   CLIENT CAROUSEL
   ===================================================== */

function makeClientCard(client) {
  const tag = client?.link ? 'a' : 'div';
  const el  = document.createElement(tag);
  el.className = 'client-card';

  if (client?.link) {
    el.href   = client.link;
    el.target = '_blank';
    el.rel    = 'noopener noreferrer';
    el.setAttribute('aria-label',
      `${client.name}${client.subs ? ', ' + client.subs : ''} (opens in new tab)`);
  }

  const pfp = document.createElement('div');
  pfp.className = 'client-pfp';

  if (client?.pfp) {
    const img   = document.createElement('img');
    img.src     = client.pfp;
    img.alt     = '';
    img.width   = 72;
    img.height  = 72;
    img.loading = 'lazy';
    pfp.appendChild(img);
  } else {
    const ph       = document.createElement('span');
    ph.className   = 'client-pfp-placeholder';
    ph.textContent = client?.name
      ? client.name.replace(/^@/, '').slice(0, 2).toUpperCase()
      : '?';
    pfp.appendChild(ph);
  }

  const name       = document.createElement('span');
  name.className   = 'client-name';
  name.textContent = client?.name ?? '[TBC]';

  const subs       = document.createElement('span');
  subs.className   = 'client-subs';
  subs.textContent = client?.subs ?? '';

  el.append(pfp, name, subs);
  return el;
}

/* rAF-based seamless scroll — no CSS animation */
function startCarousel(track, origCount, speed = 55) {
  const SPEED = speed; // px per second
  let pos    = 0;
  let last   = null;
  let paused = false;
  let halfW  = 0;

  function measure() {
    /* offsetLeft of first clone = exact pixel distance for a seamless reset.
       scrollWidth/2 is wrong when the track has CSS padding. */
    const firstClone = track.children[origCount];
    halfW = firstClone ? firstClone.offsetLeft : track.scrollWidth / 2;
  }

  function tick(ts) {
    if (!paused && halfW > 0) {
      if (last !== null) {
        pos += SPEED * (ts - last) / 1000;
        if (pos >= halfW) pos -= halfW;
        track.style.transform = `translateX(${-pos}px)`;
      }
    }
    last = ts;
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(() => { measure(); requestAnimationFrame(tick); });
  track.addEventListener('mouseenter', () => { paused = true;  last = null; });
  track.addEventListener('mouseleave', () => { paused = false; });
  window.addEventListener('resize', measure, { passive: true });
}

function populateCarousel(clients) {
  const track = document.getElementById('clientTrack');
  if (!track) return;

  track.innerHTML = '';

  if (!clients.length) {
    const msg       = document.createElement('span');
    msg.className   = 'carousel-empty';
    msg.textContent = 'No clients yet — add channel URLs to data/clients.json';
    track.appendChild(msg);
    return;
  }

  /* Append one set, measure, then repeat until the wrap is filled */
  clients.forEach(c => track.appendChild(makeClientCard(c)));

  requestAnimationFrame(() => {
    const oneSetW = track.scrollWidth;
    const wrapW   = track.parentElement?.offsetWidth || 900;
    const reps    = Math.max(1, Math.ceil(wrapW / oneSetW) + 1);

    for (let i = 1; i < reps; i++) {
      clients.forEach(c => track.appendChild(makeClientCard(c)));
    }

    const origCount = track.children.length;
    Array.from(track.children).forEach(card => track.appendChild(card.cloneNode(true)));

    startCarousel(track, origCount, 42); /* client carousel — slowest */
  });
}

async function initClients(clientConfig) {
  const track = document.getElementById('clientTrack');
  if (!track) return;

  if (!clientConfig.length) {
    const msg       = document.createElement('span');
    msg.className   = 'carousel-empty';
    msg.textContent = 'Add entries to data/clients.json';
    track.appendChild(msg);
    return;
  }

  /* Split: strings are YouTube URLs to fetch; objects are manual entries (shown immediately) */
  const youtubeUrls   = clientConfig.filter(c => typeof c === 'string');
  const manualClients = clientConfig.filter(c => c && typeof c === 'object');

  const apiKey = getApiKey();
  let youtubeClients = [];

  if (youtubeUrls.length) {
    if (!apiKey) {
      /* No key — show link-only placeholders for YouTube entries */
      youtubeClients = youtubeUrls.map((url, i) => ({
        name: `Client ${i + 1}`, handle: url, subs: null, pfp: null, link: url,
      }));
    } else {
      const cached = readCache();
      if (cached) {
        youtubeClients = cached;
      } else {
        const status       = document.createElement('span');
        status.className   = 'carousel-status';
        status.textContent = 'Loading channels…';
        track.appendChild(status);

        try {
          const settled = await Promise.allSettled(youtubeUrls.map(fetchChannel));
          youtubeClients = settled.map((r, i) =>
            (r.status === 'fulfilled' && r.value)
              ? r.value
              : { name: youtubeUrls[i], handle: youtubeUrls[i], subs: null, pfp: null, link: youtubeUrls[i] }
          );
          writeCache(youtubeClients);
        } catch (err) {
          console.error('Client carousel fetch failed:', err);
        }
      }
    }
  }

  /* Manual entries first (real images, no API needed), then YouTube-fetched */
  populateCarousel([...manualClients, ...youtubeClients]);
}


/* =====================================================
   WORK CAROUSELS
   ===================================================== */

function makeWorkCard(project, type) {
  const isShort  = type === 'short';
  const tagClass = isShort ? 'card-tag--short' : 'card-tag--long';
  const tagLabel = isShort ? 'Short'            : 'Long';
  const cardMod  = isShort ? 'work-card--short' : 'work-card--long';

  const el = document.createElement(project.link ? 'a' : 'div');
  el.className = `work-card ${cardMod}`;
  if (project.link) {
    el.href   = project.link;
    el.target = '_blank';
    el.rel    = 'noopener noreferrer';
  }

  const thumb = document.createElement('div');
  thumb.className = 'card-thumb';

  const tag       = document.createElement('span');
  tag.className   = `card-tag ${tagClass}`;
  tag.textContent = tagLabel;
  thumb.appendChild(tag);

  if (project.thumb) {
    const img   = document.createElement('img');
    img.src     = project.thumb;
    img.alt     = '';
    img.loading = 'lazy';
    thumb.appendChild(img);
  } else {
    const ph       = document.createElement('span');
    ph.className   = 'card-thumb-placeholder';
    ph.textContent = '[TBC]';
    thumb.appendChild(ph);
  }

  const info = document.createElement('div');
  info.className = 'card-info';

  const title       = document.createElement('span');
  title.className   = 'card-title';
  title.textContent = project.title;

  const creator       = document.createElement('span');
  creator.className   = 'card-creator';
  creator.textContent = project.creator;

  info.append(title, creator);

  if (project.desc) {
    const desc       = document.createElement('span');
    desc.className   = 'card-desc';
    desc.textContent = project.desc;
    info.appendChild(desc);
  }

  el.append(thumb, info);
  return el;
}

function populateWorkCarousel(projects, trackId, type, speed = 55) {
  const track = document.getElementById(trackId);
  if (!track) return;

  track.innerHTML = '';

  if (!projects.length) {
    const msg       = document.createElement('span');
    msg.className   = 'carousel-empty';
    msg.textContent = 'No projects yet — add entries to data/projects.json';
    track.appendChild(msg);
    return;
  }

  projects.forEach(p => track.appendChild(makeWorkCard(p, type)));

  requestAnimationFrame(() => {
    const oneSetW = track.scrollWidth;
    const wrapW   = track.parentElement?.offsetWidth || 900;
    const reps    = Math.max(1, Math.ceil(wrapW / oneSetW) + 1);

    for (let i = 1; i < reps; i++) {
      projects.forEach(p => track.appendChild(makeWorkCard(p, type)));
    }

    const origCount = track.children.length;
    Array.from(track.children).forEach(card => track.appendChild(card.cloneNode(true)));
    startCarousel(track, origCount, speed);
  });
}


/* =====================================================
   SALE BANNER
   ===================================================== */

/* Parse "YYYY-MM-DD HH:MM:SS" as Europe/London local time → UTC Date.
   Uses the browser's Intl engine so BST/GMT is handled automatically. */
function parseLondonDatetime(str) {
  const [datePart, timePart] = str.trim().split(' ');
  const [year, month, day]   = datePart.split('-').map(Number);
  const [hour, min, sec]     = (timePart || '00:00:00').split(':').map(Number);

  /* Find what UTC offset London has at approximately that moment by asking
     Intl to format a candidate UTC timestamp in London time, then compare. */
  function londonOffsetMs(utcTs) {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(new Date(utcTs)).map(p => [p.type, +p.value]));
    const londonUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return utcTs - londonUtc;
  }

  const naiveUtc  = Date.UTC(year, month - 1, day, hour, min, sec);
  const offsetMs  = londonOffsetMs(naiveUtc);
  return new Date(naiveUtc + offsetMs);
}

function formatCountdown(ms) {
  if (ms <= 0) return 'Expired';
  const s   = Math.floor(ms / 1000);
  const sec = s % 60;
  const m   = Math.floor(s / 60);
  const min = m % 60;
  const h   = Math.floor(m / 60);
  const hr  = h % 24;
  const day = Math.floor(h / 24);
  return (day ? day + 'd ' : '') + (hr ? hr + 'h ' : '') + (min ? min + 'm ' : '') + sec + 's';
}

function initSaleBanner(sale) {
  if (!sale?.active) return;
  if (sessionStorage.getItem('sale-dismissed')) return;

  const banner = document.getElementById('sale-banner');
  if (!banner) return;

  /* If ends is set and already expired, skip the banner entirely */
  const endDate = sale.ends ? parseLondonDatetime(sale.ends) : null;
  if (endDate && endDate <= new Date()) return;

  const label       = document.createElement('span');
  label.className   = 'sale-label';
  label.textContent = sale.label || 'SALE';

  const text       = document.createElement('span');
  text.className   = 'sale-text';
  text.textContent = sale.text || '';

  banner.append(label, text);

  if (endDate) {
    const ends     = document.createElement('span');
    ends.className = 'sale-ends';
    banner.appendChild(ends);

    function tick() {
      const remaining = endDate - new Date();
      if (remaining <= 0) {
        banner.classList.remove('active');
        return;
      }
      ends.textContent = 'Ends in ' + formatCountdown(remaining);
    }
    tick();
    setInterval(tick, 1000);
  }

  const close     = document.createElement('button');
  close.className = 'sale-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.addEventListener('click', () => {
    banner.classList.remove('active');
    sessionStorage.setItem('sale-dismissed', '1');
  });
  banner.appendChild(close);

  banner.classList.add('active');

  /* Keep --top-offset in sync so anchor scrolls clear the full sticky bar */
  requestAnimationFrame(() => {
    const siteTop = document.querySelector('.site-top');
    if (siteTop) {
      document.documentElement.style.setProperty('--top-offset', siteTop.offsetHeight + 'px');
    }
  });
}


/* =====================================================
   LONDON CLOCK
   ===================================================== */

function initLondonClock() {
  const el = document.getElementById('london-clock');
  if (!el) return;

  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });

  function tick() { el.textContent = fmt.format(new Date()); }
  tick();
  setInterval(tick, 1000);
}


/* =====================================================
   SCROLL PLAYHEAD
   ===================================================== */

function initPlayhead() {
  const bar = document.querySelector('.playhead');
  if (!bar) return;
  window.addEventListener('scroll', () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
  }, { passive: true });
}


/* =====================================================
   PANEL SCROLL FADE-IN
   ===================================================== */

function initScrollFade() {
  const panels = document.querySelectorAll('.panel');
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    panels.forEach(p => p.classList.add('in-view'));
    return;
  }
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in-view'); obs.unobserve(e.target); }
    });
  }, { threshold: 0.07 });
  panels.forEach(p => obs.observe(p));
}


/* =====================================================
   MOBILE NAV
   ===================================================== */

function initMobileNav() {
  const toggle = document.querySelector('.nav-toggle');
  const menu   = document.getElementById('nav-menu');
  if (!toggle || !menu) return;

  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    menu.classList.toggle('open', !open);
  });

  menu.querySelectorAll('a').forEach(a => {
    a.addEventListener('click', () => {
      toggle.setAttribute('aria-expanded', 'false');
      menu.classList.remove('open');
    });
  });
}


/* =====================================================
   INIT
   ===================================================== */

document.addEventListener('DOMContentLoaded', async () => {
  initLondonClock();

  const [projectsRes, clientsRes, saleRes] = await Promise.allSettled([
    fetch('data/projects.json').then(r => r.json()),
    fetch('data/clients.json').then(r => r.json()),
    fetch('data/sale.json').then(r => r.json()),
  ]);

  const projects     = projectsRes.status === 'fulfilled' ? projectsRes.value : {};
  const clientConfig = clientsRes.status  === 'fulfilled' ? clientsRes.value  : [];
  const sale         = saleRes.status     === 'fulfilled' ? saleRes.value     : null;

  initSaleBanner(sale);

  populateWorkCarousel(projects.short ?? [], 'short-track', 'short', 32);
  populateWorkCarousel(projects.long  ?? [], 'long-track',  'long',  68);
  initClients(clientConfig);
  initPlayhead();
  initScrollFade();
  initMobileNav();
});
