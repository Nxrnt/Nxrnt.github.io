/* =====================================================
   EDITORNIXIE — main.js
   ===================================================== */

/* YouTube channel and video details (names, avatars, subs, titles, views)
   come from data/youtube.json, written at deploy time by
   scripts/fetch-youtube.mjs. The browser never calls the YouTube API.
   That script never publishes blank data: if the API fails it keeps the
   last good data or stops the build. Set once on load, in the init below. */
let ytData = { channels: {}, videos: {} };
/* TikTok play counts by link, from data/social.json (written at deploy time
   by scripts/fetch-tiktok.py from the CSVs' "TikTok Link" column) */
let socialData = { tiktok: {} };


/* =====================================================
   MOTION PREFERENCE
   <html data-motion="reduce|full"> is the one source of truth. The inline
   script in index.html's <head> sets it before first paint (saved choice,
   else the OS setting, followed live). The footer switch changes it. Code
   reads reducedMotion() and reacts to changes with onMotionChange(); the
   CSS uses html[data-motion="reduce"] selectors. Never check the
   prefers-reduced-motion media query directly.
   ===================================================== */

const MOTION_PREF_KEY = 'motion-pref';

function reducedMotion() {
  return document.documentElement.dataset.motion === 'reduce';
}

/* fn(reduced) runs whenever data-motion changes (switch or OS setting) */
const motionListeners = [];
function onMotionChange(fn) {
  motionListeners.push(fn);
}
new MutationObserver(() => {
  const reduced = reducedMotion();
  motionListeners.forEach(fn => { try { fn(reduced); } catch (err) { console.error(err); } });
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });

/* Footer "Reduce motion" switch (role="switch"). Saves the choice, so the
   OS setting no longer applies on this browser. */
function initMotionToggle() {
  const btn = document.getElementById('motion-toggle');
  if (!btn) return;
  const state = btn.querySelector('.motion-toggle-state');

  const render = () => {
    const reduced = reducedMotion();
    btn.setAttribute('aria-checked', String(reduced));
    if (state) state.textContent = reduced ? 'On' : 'Off';
    /* What a click switches TO: Umami reads this in its own click listener,
       which runs before the one below */
    btn.dataset.umamiEventState = reduced ? 'full' : 'reduce';
  };

  btn.addEventListener('click', () => {
    const next = reducedMotion() ? 'full' : 'reduce';
    try { localStorage.setItem(MOTION_PREF_KEY, next); } catch {} /* storage blocked: still works this visit */
    document.documentElement.setAttribute('data-motion', next);
  });
  onMotionChange(render);
  render();
  btn.hidden = false;
}

/* The hero heading flickers once on load and never again: once it has
   played (or motion changes, or the page opens with reduced motion), it's
   switched off for good, so turning motion back on doesn't replay it. */
function initHeadingFlicker() {
  const heading = document.querySelector('.hero-heading');
  if (!heading) return;
  const done = () => heading.classList.add('flicker-done');
  if (reducedMotion()) { done(); return; }
  heading.addEventListener('animationend', done, { once: true });
  onMotionChange(done);
}


/* =====================================================
   ANALYTICS — Umami Cloud (cookieless)
   Contact links use data-umami-event attributes. Showreel and project
   plays are tracked from code so only real plays count (not taps that
   just pause a carousel, or clicks that mute).
   ===================================================== */

/* Umami's script loads deferred, so events fired before it's ready
   (e.g. the first section view on load) are queued and sent once it is. */
const pendingEvents = [];
let flushTimer = null;

function trackEvent(event, data) {
  if (window.umami?.track) {
    try { window.umami.track(event, data); } catch {}
    return;
  }
  pendingEvents.push([event, data]);
  if (flushTimer) return;
  let tries = 0;
  flushTimer = setInterval(() => {
    tries++;
    if (window.umami?.track) {
      pendingEvents.splice(0).forEach(([e, d]) => { try { window.umami.track(e, d); } catch {} });
    }
    if (window.umami?.track || tries > 40) { /* give up after ~20s (e.g. blocked) */
      clearInterval(flushTimer);
      flushTimer = null;
    }
  }, 500);
}

/* "Section view": a one-page site only ever logs "/" as a page, so each
   section reports once per visit when it reaches the middle of the screen.
   Gives a scroll funnel: intro → work → about → details → contact → footer. */
function initSectionViews() {
  if (!('IntersectionObserver' in window)) return;
  const seen = new Set();
  const report = (entries, obs) => {
    entries.forEach(e => {
      const section = e.target.dataset.section;
      if (!e.isIntersecting || seen.has(section)) return;
      seen.add(section);
      obs.unobserve(e.target);
      trackEvent('Section view', { section });
    });
  };

  /* Sections: when they cross the middle 20% of the screen */
  const middle = new IntersectionObserver(report, { rootMargin: '-40% 0px -40% 0px' });
  document.querySelectorAll('section[data-section]').forEach(el => middle.observe(el));

  /* Footer can't reach the middle (it's the bottom of the page): half visible counts */
  const bottom = new IntersectionObserver(report, { threshold: 0.5 });
  document.querySelectorAll('footer[data-section]').forEach(el => bottom.observe(el));
}

/* Header nav: marks the link for the section in the middle of the screen
   (aria-current + gold underline in css). Nothing marked in the hero. */
function initNavCurrent() {
  if (!('IntersectionObserver' in window)) return;
  const links = new Map([...document.querySelectorAll('.nav-list a[href^="#"]')]
    .map(a => [a.getAttribute('href').slice(1), a]));
  const set = id => links.forEach((a, key) => {
    if (key === id) a.setAttribute('aria-current', 'location');
    else a.removeAttribute('aria-current');
  });
  const obs = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) set(e.target.id);
      else if (links.get(e.target.id)?.hasAttribute('aria-current')) set(null);
    });
  }, { rootMargin: '-45% 0px -54% 0px' });
  document.querySelectorAll('main > section[id]').forEach(sec => { if (links.has(sec.id)) obs.observe(sec); });
}

/* "Section click": every click on something interactive, tagged with the
   section it happened in (data-section on each <section>/header/footer).
   The video player pop-up counts as its own "player" section. */
const CLICKABLE = 'a, button, summary, input, [role="button"], .work-card, .client-card, .showreel-placeholder';

function initSectionTracking() {
  document.addEventListener('click', e => {
    const target = e.target.closest?.(CLICKABLE);
    if (!target) return;
    const section = target.closest('[data-section]')?.dataset.section
      || (target.closest('#player') ? 'player' : 'other');
    trackEvent('Section click', { section });
  }, { capture: true, passive: true });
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

/* Channel details from data/youtube.json, or null if it isn't there
   (only happens locally, before scripts/fetch-youtube.mjs has been run) */
function lookupChannel(url) {
  const ch = ytData.channels?.[url];
  return ch ? { ...ch, link: url } : null;
}

/* No client cache: channels are fetched fresh on every load so
   changes always show immediately. Clear caches left by older versions. */
try {
  localStorage.removeItem('nx_clients_v1');
  localStorage.removeItem('nx_clients_v2');
} catch {}

/* Placeholder avatar for channels without a fetched pfp.
   Checked once on load; if the file is missing, cards fall back to initials. */
const BLANK_AVATAR = 'images/blank-avatar.webp';
let blankAvatarSrc = null;
const blankAvatarCheck = new Promise(resolve => {
  const img   = new Image();
  img.onload  = () => { blankAvatarSrc = BLANK_AVATAR; resolve(); };
  img.onerror = () => resolve();
  img.src     = BLANK_AVATAR;
});

/* Local development only: shown when data/youtube.json is missing. On the
   live site the build guarantees every channel has real data. */
function placeholderClient(url) {
  const parsed = parseChannelUrl(url);
  const name = parsed && parsed.param !== 'id' ? parsed.value.replace(/^@/, '') : 'YouTube channel';
  return { name, handle: url, subs: isLocalDev() ? fakeSubs(url) : null, pfp: null, link: url };
}

/* Fake sub counts, for checking the layout locally without data/youtube.json.
   Only on this machine (localhost / file://), never on the live site, where
   the brief forbids invented stats. */
function isLocalDev() {
  const host = location.hostname;
  return location.protocol === 'file:' || host === '' || host === 'localhost' ||
    host === '[::1]' || /^127\./.test(host) || host.endsWith('.local');
}

/* Same URL → same number on every reload, so the layout doesn't jump about */
function fakeSubs(url) {
  let h = 0;
  for (const c of url) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const n = [800, 3_400, 12_000, 48_000, 156_000, 428_000, 1_200_000][h % 7];
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M subs';
  if (n >= 1_000)     return Math.round(n / 1_000) + 'K subs';
  return n + ' subs';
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

  const pfpSrc = client?.pfp || blankAvatarSrc;
  if (pfpSrc) {
    const img   = document.createElement('img');
    img.src     = pfpSrc;
    img.alt     = '';
    img.width   = 48;
    img.height  = 48;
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

  const text = document.createElement('span');
  text.className = 'client-text';
  text.append(name, subs);

  el.append(pfp, text);
  return el;
}

/* =====================================================
   CAROUSEL MOTION: one requestAnimationFrame loop per carousel
   (short form, long form and clients all run on this)

   Performance
   - Moves the track with transform: translate3d() only (the track has
     will-change: transform, so it's its own compositor layer).
   - Time-based: px per second × seconds since the last frame, so the
     speed is the same on 60 Hz phones and 120 Hz iPads.
   - No layout reads in the loop. The width of one set of cards is measured
     in a ResizeObserver callback (after layout, so no forced reflow): once
     at the start, then only when the track changes size.
   - Seamless: the cards are duplicated once, and the position wraps with
     modulo at the width of one set.
   - Sleeps while off screen (IntersectionObserver), in a background tab,
     and when at rest (cruise speed 0 and nothing moving).

   Touch / mouse drag with momentum
   - Pointer Events. The track has touch-action: pan-y, so vertical swipes
     still scroll the page and sideways ones come here.
   - While dragging, the track follows the finger 1:1. Velocity is
     measured over the last ~100 ms of movement.
   - On release it carries on at that velocity (capped), then eases back
     to cruise speed with exponential friction (time constant 0.6 s), so a
     hard flick glides for 1–2 s. Flicked backwards: it glides back, slows,
     and turns round. Released slower than cruise, or held still: it eases
     up to cruise over ~0.5 s. Nothing snaps.
   - Moved more than 6 px: the click is cancelled, so a drag never opens
     a video.
   - Cruise speed is 0 while paused (Pause button, mouse over the row,
     keyboard focus in it) and with reduced motion: dragging and flicks
     still work, and glide to a stop.
   ===================================================== */

const MOTION = {
  FRICTION_TAU:   0.6,  /* s: faster than cruise (or backwards) → back to cruise */
  EASE_UP_TAU:    0.16, /* s: slower than cruise → cruise; ~0.5 s to get there */
  MAX_V:          3000, /* px/s: cap, so a huge flick can't send it flying */
  SAMPLE_MS:      100,  /* velocity from the last 100 ms of the drag */
  DRAG_THRESHOLD: 6,    /* px: moved further than this = a drag, not a tap */
  MAX_DT:         0.05, /* s: longest step per frame, so a hitch can't jump it */
};

/* Calls read() once the browser has laid el out (in a ResizeObserver
   callback, which runs after layout), so reading sizes costs no forced
   reflow. Resolves with what read() returns. */
function afterLayout(el, read) {
  return new Promise(resolve => {
    const ro = new ResizeObserver(() => { ro.disconnect(); resolve(read()); });
    ro.observe(el);
  });
}

/* track: the moving row. Its first origCount children are one full set;
   the rest are an identical copy, for the seamless wrap. */
function startCarousel(track, origCount, speed = CAROUSEL_BASE_SPEED) {
  /* Follows the motion setting: cruise speed 0 with reduced motion.
     Dragging and flicks still work either way. */
  const follow = reduced => { track.dataset.paused = String(reduced); };
  follow(reducedMotion());
  onMotionChange(follow);

  let setW  = 0;    /* width of one set of cards: the wrap point */
  let pos   = 0;    /* px moved, kept in 0 ≤ pos < setW */
  let v     = 0;    /* px/s; positive = cards travel left (the normal way) */
  let drawn = NaN;  /* last position written to the transform */
  let wheelPending = 0; /* wheel distance still to glide (mouse/trackpad) */
  let hover = false;
  let focus = false;
  let onScreen = false;
  let rafId = 0;
  let last  = 0;
  let drag  = null; /* { id, startX, startPos, moved, captured, samples: [{ t, x }] } */
  let suppressClick = false;

  /* Normal speed. 0 = paused: it glides to a stop instead. */
  const cruise = () => (track.dataset.paused === 'true' || hover || focus ? 0 : speed);
  const wrap   = x => (setW > 0 ? ((x % setW) + setW) % setW : 0);

  function render() {
    if (pos === drawn) return;
    drawn = pos;
    track.style.transform = `translate3d(${-pos}px, 0, 0)`;
  }

  function frame(now) {
    rafId = 0;
    const dt = Math.min(Math.max((now - last) / 1000, 0), MOTION.MAX_DT);
    last = now;

    if (!drag) {
      const target = cruise();
      /* Faster than cruise, or going backwards: friction brings it back.
         Slower than cruise (same direction): ease up to it. */
      const tau  = v > target || v < 0 ? MOTION.FRICTION_TAU : MOTION.EASE_UP_TAU;
      const prev = v;
      v = target + (v - target) * Math.exp(-dt / tau);
      if (Math.abs(v - target) < 0.5) v = target;
      pos += (prev + v) / 2 * dt;

      /* Wheel / trackpad: cover a share of the remaining distance each frame
         (ease-out, ~90 ms time constant) */
      if (wheelPending) {
        const step = Math.abs(wheelPending) < 0.5
          ? wheelPending
          : wheelPending * (1 - Math.exp(-dt * 1000 / 90));
        wheelPending -= step;
        pos += step;
      }
      pos = wrap(pos);
    }
    render();

    /* At rest (nothing moving, nothing to do): stop asking for frames */
    if (drag || v !== 0 || wheelPending || cruise() !== 0) wake();
  }

  function wake() {
    if (rafId || !onScreen || document.hidden || setW <= 0) return;
    if (!last || performance.now() - last > 100) last = performance.now(); /* fresh start: no jump */
    rafId = requestAnimationFrame(frame);
  }

  function sleep() {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  /* ---- Measuring: only when the track changes size (and once at start) ---- */
  new ResizeObserver(() => {
    const first = track.children[0];
    const clone = track.children[origCount];
    const w = first && clone ? clone.offsetLeft - first.offsetLeft : 0;
    if (w > 0 && w !== setW) {
      pos  = setW > 0 ? pos * w / setW : pos; /* keep the same place in the loop */
      setW = w;
      pos  = wrap(pos);
      drawn = NaN;
    }
    wake();
  }).observe(track);

  /* ---- Run only while on screen and the tab is visible ---- */
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (onScreen) wake(); else sleep();
  }, { rootMargin: '100px 0px' }).observe(track.parentElement || track);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sleep(); else wake();
  });

  /* Pause / Play button (data-paused) changes the cruise speed */
  new MutationObserver(wake).observe(track, { attributes: true, attributeFilter: ['data-paused'] });

  /* Mouse over the row: glide to a stop, as before. pointerType check stops
     touch screens' emulated hover from stopping it on every tap. */
  track.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { hover = true;  wake(); } });
  track.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { hover = false; wake(); } });

  /* Keyboard focus inside the row: stop (WCAG 2.2.2). Only keyboard focus
     (:focus-visible), so a tap or click doesn't leave it stopped. */
  const keyboardFocus = el => { try { return el.matches(':focus-visible'); } catch { return true; } };
  track.addEventListener('focusin', e => {
    if (keyboardFocus(e.target)) { focus = true; wake(); }
  });
  track.addEventListener('focusout', e => {
    if (!track.contains(e.relatedTarget)) { focus = false; wake(); }
  });

  /* ---- Wheel: while stopped (hover, focus or paused), the mouse wheel or a
     sideways trackpad swipe moves the row instead of the page ---- */
  track.addEventListener('wheel', e => {
    if (cruise() !== 0) return;
    /* Firefox can report lines or pages instead of pixels */
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? (track.parentElement?.clientWidth || 600) : 1;
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const dx = (sideways ? e.deltaX : e.deltaY) * unit;
    if (!dx) return;
    if (!sideways && !hover && !e.shiftKey) return; /* vertical wheel only while the mouse is over it */
    e.preventDefault();
    if (reduced.matches) { pos = wrap(pos + dx); render(); }
    else { wheelPending += dx; wake(); }
  }, { passive: false });

  /* ---- Drag (finger, pen or mouse) with momentum ---- */
  const addSample = (t, x) => {
    const s = drag.samples;
    s.push({ t, x });
    /* keep the last ~100 ms, plus one older point to measure across it */
    while (s.length > 2 && t - s[1].t > MOTION.SAMPLE_MS) s.shift();
  };

  /* px/s over the last ~100 ms; 0 if the finger was held still */
  const releaseVelocity = now => {
    const s = drag.samples;
    const newest = s[s.length - 1];
    if (s.length < 2 || now - newest.t > MOTION.SAMPLE_MS / 2) return 0;
    const oldest = s.find(p => newest.t - p.t <= MOTION.SAMPLE_MS) || s[0];
    const ms = newest.t - oldest.t;
    if (ms <= 0) return 0;
    const vel = (oldest.x - newest.x) / ms * 1000; /* finger left → cards left → + */
    return Math.max(-MOTION.MAX_V, Math.min(MOTION.MAX_V, vel));
  };

  track.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (drag || setW <= 0) return;
    /* The finger catches the row: it stops dead under it */
    drag = { id: e.pointerId, startX: e.clientX, startPos: pos, moved: 0, captured: false, samples: [] };
    addSample(e.timeStamp, e.clientX);
    v = 0;
    wheelPending = 0;
    wake();
  });

  track.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    drag.moved = Math.max(drag.moved, Math.abs(dx));
    if (!drag.captured && drag.moved > MOTION.DRAG_THRESHOLD) {
      drag.captured = true;
      track.setPointerCapture?.(e.pointerId);
      track.classList.add('is-dragging');
    }
    pos = wrap(drag.startPos - dx); /* 1:1 with the finger */
    addSample(e.timeStamp, e.clientX);
    wake();
  });

  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    /* pointercancel = the browser took the gesture (vertical page scroll):
       its coordinates aren't reliable, so use the samples we have */
    if (e.type === 'pointerup') addSample(e.timeStamp, e.clientX);
    v = releaseVelocity(e.timeStamp);
    if (drag.moved > MOTION.DRAG_THRESHOLD) {
      suppressClick = true; /* the click that follows a drag isn't a tap */
      setTimeout(() => { suppressClick = false; }, 0);
    }
    if (drag.captured && track.hasPointerCapture?.(e.pointerId)) track.releasePointerCapture(e.pointerId);
    track.classList.remove('is-dragging');
    drag = null;
    wake();
  };
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  /* Capture phase: runs before the player's click handler */
  track.addEventListener('click', e => {
    if (!suppressClick) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    suppressClick = false;
  }, true);

  /* Stop the browser's own link/image drag ghost */
  track.addEventListener('dragstart', e => e.preventDefault());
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

  /* Append one set, measure it once laid out (all reads first), then
     repeat until the wrap is filled (all writes after) */
  clients.forEach(c => track.appendChild(makeClientCard(c)));

  afterLayout(track, () => ({
    oneSetW: track.scrollWidth,
    wrapW:   track.parentElement?.offsetWidth || 900,
  })).then(({ oneSetW, wrapW }) => {
    const reps = Math.max(1, Math.ceil(wrapW / oneSetW) + 1);

    const extra = document.createDocumentFragment();
    for (let i = 1; i < reps; i++) {
      clients.forEach(c => extra.appendChild(makeClientCard(c)));
    }
    track.appendChild(extra);

    const origCount = track.children.length;
    const copies = document.createDocumentFragment();
    Array.from(track.children).forEach(card => copies.appendChild(card.cloneNode(true)));
    track.appendChild(copies);

    startCarousel(track, origCount, CAROUSEL_BASE_SPEED);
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

  await blankAvatarCheck;

  /* Entry formats in data/clients.json:
       "https://youtube.com/@x"                    fetch name, pfp and subs
       ["https://youtube.com/@x", "Name", "Line"]  same, but "Name" replaces the
                                                   channel name and "Line" replaces
                                                   the sub count (null = keep fetched)
       { name, subs, pfp, link }                   manual entry, nothing fetched */
  /* Trial-only clients stay off the strip (they still have their cards) */
  const entries = clientConfig.filter(c => !isTrialClient(c)).map(c => {
    if (typeof c === 'string') return { url: c, name: null, line: null };
    if (Array.isArray(c) && typeof c[0] === 'string') {
      return { url: c[0], name: c[1] || null, line: c[2] || null };
    }
    return c && typeof c === 'object' ? { manual: c } : null;
  }).filter(Boolean);

  const withOverrides = (client, e) => ({
    ...client,
    name: e.name || client.name,
    subs: e.line || client.subs,
  });

  /* New random order on every page load, like the work carousels */
  populateCarousel(shuffle(entries).map(e => e.manual
    ? e.manual
    : withOverrides(lookupChannel(e.url) || placeholderClient(e.url), e)));
}


/* Speed for every carousel, in px per second — change this one number */
const CAROUSEL_BASE_SPEED = 80;

/* =====================================================
   WORK CARDS
   ===================================================== */

/* ---- Video links: YouTube or a direct video file ----
   The "Link" column of the CSVs can be either. For YouTube links:
     - thumb null  → YouTube's thumbnail (no API key needed)
     - title null  → the video's YouTube title
     - creator null → the uploading channel's name
     - views null   → the view count
   Title, creator and views come from data/youtube.json (made at deploy
   time). Locally without that file, title and creator use oEmbed and
   views are left off.
   Anything filled in by hand always wins. For direct files (.mp4 etc.)
   with thumb null, the video's first frame is used as the thumbnail. */

function parseYouTubeVideoId(url) {
  try {
    const u    = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
    if (u.pathname === '/watch') return u.searchParams.get('v');
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
    return m ? m[1] : null;
  } catch { return null; }
}

function isDirectVideo(url) {
  return typeof url === 'string' && /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url);
}

/* Title + channel via YouTube oEmbed (public, no key). Local fallback only,
   for videos not in data/youtube.json: on the live site the build has
   already filled in every video. */
async function fetchVideoDetails(ids) {
  const out = {};
  if (!ids.length) return out;
  await Promise.all(ids.map(async id => {
    try {
      const watch = `https://www.youtube.com/watch?v=${id}`;
      const res   = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
      if (!res.ok) throw new Error(`oEmbed ${res.status}`);
      const data = await res.json();
      out[id] = { title: data.title, channel: data.author_name };
    } catch (err) {
      console.error('Video details fetch failed:', id, err);
    }
  }));
  return out;
}

/* Short cards: hqdefault (480×360, 4:3) — object-fit:cover crops it to 9:16
   in the CSS. Long cards: mqdefault (320×180, 16:9) — fits the 16:9 card
   exactly, no crop. mqdefault is very rarely absent; hqdefault is the fallback
   and is set as an onerror on the <img> in makeWorkCard. */
function youTubeThumb(id, vertical) {
  if (vertical) return { src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, fallback: null };
  return {
    src:      `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    fallback: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

/* Strip internal labels — "[UNLISTED]" and "(FOR PORTFOLIO)", any case —
   from titles, plus the extra spaces they leave */
function cleanTitle(title) {
  if (!title) return title;
  return title
    .replace(/\s*\[unlisted\]\s*/gi, ' ')
    .replace(/\s*\(for portfolio\)\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/* New random order on every page load (Fisher–Yates; returns a copy) */
function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ---- Views from other platforms ----
   The Instagram Views / TikTok Views columns of shorts.csv / long.csv become
     otherViews: { instagram: 45000, tiktok: 120000 }
   They're added to the YouTube count and the card
   shows the total ("1.4M views"), with the split in a hover tooltip. */

/* 950 → "950", 1234 → "1.2K", 12345 → "12K" (rounds down, never up) */
function shortCount(n) {
  const cut = (v, unit) => (v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v)) + unit;
  if (n >= 1e9) return cut(n / 1e9, 'B');
  if (n >= 1e6) return cut(n / 1e6, 'M');
  if (n >= 1e3) return cut(n / 1e3, 'K');
  return String(n);
}

/* "1.2K views" → 1200. Only for an older youtube.json with no viewCount. */
function parseViewText(text) {
  const m = String(text || '').replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  return Math.floor(parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1));
}

const PLATFORM_NAMES = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram',
                         facebook: 'Facebook', x: 'X', twitter: 'X', twitch: 'Twitch' };

/* Returns { text, split } or null when there are no other-platform numbers */
function combinedViews(otherViews, youTubeCount) {
  const parts = Object.entries(otherViews || {})
    .map(([name, n]) => [PLATFORM_NAMES[name.toLowerCase()] || name, Number(n)])
    .filter(([, n]) => Number.isFinite(n) && n > 0);
  if (!parts.length) return null;
  if (youTubeCount > 0) parts.unshift(['YouTube', youTubeCount]);
  const total = parts.reduce((sum, [, n]) => sum + n, 0);
  return {
    text:  `${shortCount(total)} ${total === 1 ? 'view' : 'views'}`,
    split: parts.map(([name, n]) => `${name} ${shortCount(n)}`).join(' · '),
  };
}

/* ---- data/projects/shorts.csv and data/projects/long.csv ----
   One file per carousel row, one row per video. Columns are found by their
   header name, so they can be reordered. Blank cells mean "use YouTube's" /
   "none".
     Client           creator name shown on the card (blank: YouTube channel)
     Video Name       title (blank: YouTube title)
     Link             YouTube link or direct video file (blank: row skipped)
     Instagram Views  hand-typed count, added to the YouTube views
     TikTok Views     same
     Badge            extra tag, e.g. Trial, Promo or Scripted
     Format           Square for a 1:1 card in the Short row
     Thumbnail        image path, replaces YouTube's thumbnail
     Views Text       shown instead of the view count, e.g. "Trial edit"
     TikTok Link      optional; its play count is fetched at deploy time
                      (data/social.json) and replaces "TikTok Views"
     Instagram Link   optional; kept for the admin page (views stay hand-typed)
   Cells with commas need "quotes" (spreadsheet apps add them on save). */

/* Splits CSV text into rows of cells: quoted cells, "" escapes, CRLF */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^﻿/, ''); /* Excel's UTF-8 marker */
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

/* "5,204" or " 5204 " → 5204; blank or not a number → null */
const csvNumber = s => {
  const n = Number(String(s ?? '').replace(/[,\s]/g, ''));
  return s && String(s).trim() !== '' && Number.isFinite(n) ? n : null;
};

/* One CSV file → a list of project entries */
function projectsFromCsv(text) {
  const [header = [], ...rows] = parseCsv(text);
  const col = Object.fromEntries(header.map((h, i) => [h.trim().toLowerCase(), i]));
  const out = [];
  for (const r of rows) {
    const get  = name => (r[col[name]] ?? '').trim();
    const otherViews = {};
    for (const [key, name] of [['instagram views', 'instagram'], ['tiktok views', 'tiktok']]) {
      const n = csvNumber(get(key));
      if (n) otherViews[name] = n;
    }
    out.push({
      creator:    get('client')     || null,
      title:      get('video name') || null,
      link:       get('link')       || null,
      badge:      get('badge')      || null,
      format:     get('format').toLowerCase() || null,
      thumb:      get('thumbnail')  || null,
      views:      get('views text') || null,
      preview:    get('preview')    || null, /* optional column, not in the file by default */
      tiktokLink: get('tiktok link') || null, /* counts fetched at deploy time win over "TikTok Views" */
      otherViews,
    });
  }
  return out;
}

/* Entries with no video link are skipped entirely (not shown as cards) */
const hasLink = p => typeof p?.link === 'string' && p.link.trim() !== '';

async function enrichProjects(projects) {
  projects = {
    short: (projects.short ?? []).filter(hasLink),
    long:  (projects.long  ?? []).filter(hasLink),
  };
  const all = [...projects.short, ...projects.long];
  const ids = [...new Set(all.map(p => parseYouTubeVideoId(p?.link)).filter(Boolean))];
  const built   = ytData.videos ?? {};
  const details = { ...built, ...(await fetchVideoDetails(ids.filter(id => !built[id]))) };
  const views   = Object.fromEntries(ids.map(id => [id, built[id]?.views ?? null]));

  const enrich = async (p, vertical) => {
    if (!p) return p;
    const fetchedTikTok = p.tiktokLink ? socialData.tiktok?.[p.tiktokLink] : null;
    if (Number(fetchedTikTok) > 0) p = { ...p, otherViews: { ...p.otherViews, tiktok: Number(fetchedTikTok) } };
    const id   = parseYouTubeVideoId(p.link);
    const meta = id ? details[id] : null;
    const rawTitle = p.title || meta?.title;
    /* "[UNLISTED]" in the title: strip it, and hide the view count */
    /* checks YouTube's title too, so a hand-written title still hides views */
    const unlisted = /\[unlisted\]/i.test(`${p.title || ''} ${meta?.title || ''}`);
    /* Unlisted YouTube views stay out of the total, but views elsewhere still count */
    const ytCount  = !id || unlisted ? 0 : (built[id]?.viewCount ?? parseViewText(views[id]) ?? 0);
    const combined = p.views ? null : combinedViews(p.otherViews, ytCount);
    const yt = !p.thumb && id ? youTubeThumb(id, vertical) : null;
    return {
      ...p,
      title:         cleanTitle(rawTitle) || (id ? 'YouTube video' : 'Untitled'),
      creator:       p.creator || meta?.channel || '',
      views:         p.views || combined?.text || (unlisted ? null : (id ? views[id] : null)) || null,
      viewsSplit:    combined?.split || null,
      /* raw total for the stats strip: YouTube + other platforms; an unlisted
         video adds nothing, not even its TikTok/Instagram views */
      viewTotal:     unlisted ? 0 : ytCount + Object.values(p.otherViews || {}).reduce((sum, n) => sum + (Number(n) || 0), 0),
      thumb:         p.thumb || yt?.src || null,
      thumbFallback: !p.thumb ? (yt?.fallback ?? null) : null,
      videoThumb:    !p.thumb && !id && isDirectVideo(p.link) ? p.link : null,
    };
  };

  const [short, long] = await Promise.all([
    Promise.all((projects.short ?? []).map(p => enrich(p, true))),
    Promise.all((projects.long  ?? []).map(p => enrich(p, false))),
  ]);
  return { short, long };
}

/* ---- Stats strip: "2.1M+ views · 11 creators · 21 edits" ----
   views    = sum of every card's views (YouTube + Instagram/TikTok);
              unlisted videos add nothing
   creators = data/clients.json, or the distinct creators on the cards
              if that's more. Trial clients don't count: a clients.json
              entry whose line (3rd value, or "subs") mentions "trial", and card creators who
              only have Trial cards
   edits    = cards in both rows (rows with no link don't count)
   Refreshes with the daily rebuild of data/youtube.json. */
const isTrialCard   = p => /trial/i.test(`${p.badge || ''} ${p.views || ''}`);
const isTrialClient = c => /trial/i.test(String((Array.isArray(c) ? c[2] : c?.subs) || ''));

function renderStats(projects, clientConfig) {
  const strip = document.getElementById('stats-strip');
  if (!strip) return;
  const all = [...(projects.short ?? []), ...(projects.long ?? [])];

  const views     = all.reduce((sum, p) => sum + (p.viewTotal || 0), 0);
  const fromCards = new Set(all.filter(p => !isTrialCard(p))
    .map(p => (p.creator || '').trim().toLowerCase()).filter(Boolean)).size;
  const clients   = Array.isArray(clientConfig) ? clientConfig.filter(c => !isTrialClient(c)).length : 0;
  const creators  = Math.max(clients, fromCards);
  const edits     = all.length;

  const stats = [];
  /* views only once there's a real number (locally without youtube.json it'd be tiny) */
  if (views >= 1000) stats.push([`${shortCount(views)}+`, 'views', 'stat--views']);
  if (creators)      stats.push([String(creators), creators === 1 ? 'creator' : 'creators']);
  if (edits)         stats.push([String(edits), edits === 1 ? 'edit' : 'edits']);
  if (!stats.length) return;

  strip.innerHTML = '';
  stats.forEach(([value, label, mod]) => {
    const item = el('div', mod ? `stat ${mod}` : 'stat');
    if (mod === 'stat--views') item.title = 'YouTube, TikTok and Instagram combined';
    item.append(el('dt', 'stat-label', label), el('dd', 'stat-value', value));
    strip.appendChild(item);
  });
  strip.hidden = false;
}

/* URL for srcset: forward slashes (the CSVs sometimes have Windows "\"),
   and spaces/commas encoded, since srcset splits on them */
const cssUrl = path => encodeURI(String(path).replace(/\\/g, '/')).replace(/,/g, '%2C');

/* images/thumb/Name.webp → images/thumb/Name-300.webp; null for remote URLs.
   Lowercase "thumb" only: GitHub Pages is case-sensitive, so a CSV path
   spelled "Thumb" wouldn't load either. */
function localThumb300(path) {
  const p = String(path || '').replace(/\\/g, '/');
  if (!/^(\.\/)?images\/thumb\//.test(p)) return null;
  const small = p.replace(/\.(webp|png|jpe?g)$/i, '-300.webp');
  return small === p ? null : cssUrl(small);
}

function makeWorkCard(project, type) {
  /* "format": "square" entries live in the short row but get a 1:1 card.
     No Short/Long tag on any card: the row headings already say which is
     which. Only "badge" (e.g. "Promo") adds a tag. */
  const format   = project.format === 'square' ? 'square' : type;
  const isShort  = type === 'short';
  const cardMod  = `work-card--${format}`;

  const el = document.createElement(project.link ? 'a' : 'div');
  el.className = `work-card ${cardMod}`;
  if (project.link) {
    el.href   = project.link;
    el.target = '_blank';
    el.rel    = 'noopener noreferrer';

    /* Playable on-site: the player reads these data-* attributes */
    const ytId = parseYouTubeVideoId(project.link);
    if (ytId || isDirectVideo(project.link)) {
      el.dataset.player = ytId ? 'youtube' : 'file';
      el.dataset.src    = ytId || project.link;
      el.dataset.format = format;
      el.dataset.title  = project.title || '';
      el.dataset.creator = (project.creator || '').toLowerCase(); /* testimonial "Watch my edit" */
      el.dataset.views   = String(project.viewTotal || 0);
      el.setAttribute('aria-label', `Play ${project.title || 'video'}`);
    }
  }

  const thumb = document.createElement('div');
  thumb.className = 'card-thumb';

  if (project.thumb) {
    /* alt="" because the card's title (and aria-label) already names the
       video. width/height give the browser the shape before it loads; CSS
       sets the real size. */
    const [w, h] = { short: [540, 960], long: [640, 360], square: [540, 540] }[format];
    const img    = document.createElement('img');
    img.src      = project.thumb;
    img.alt      = '';
    img.width    = w;
    img.height   = h;
    img.loading  = 'lazy';
    img.decoding = 'async';
    /* Local Short/square thumbnails (images/thumb/, 540px wide) also have a
       300px copy, made by scripts/make-thumbs.py: small screens at 1x take
       that one. sizes = the card's width in css/style.css (--short-w). */
    const small = format !== 'long' ? localThumb300(project.thumb) : null;
    if (small) {
      img.srcset = `${small} 300w, ${cssUrl(project.thumb)} 540w`;
      img.sizes  = '(max-width: 680px) 46vw, 210px'; /* card width (css: .work-row--short) */
    }
    /* HTML attribute survives cloneNode(true); JS onerror listener does not.
       Missing 300px copy (new thumbnail, not deployed yet): drop the srcset
       and use the original. */
    if (project.thumbFallback) {
      img.setAttribute('onerror', `this.onerror=null;this.src='${project.thumbFallback}'`);
    } else if (small) {
      img.setAttribute('onerror', `this.onerror=null;this.removeAttribute('srcset')`);
    }
    thumb.appendChild(img);
  } else if (project.videoThumb) {
    /* Direct video file with no thumb: show its first frame */
    const vid       = document.createElement('video');
    vid.src         = project.videoThumb + '#t=0.1';
    vid.muted       = true;
    vid.playsInline = true;
    vid.preload     = 'metadata';
    vid.setAttribute('aria-hidden', 'true');
    vid.tabIndex    = -1;
    thumb.appendChild(vid);
  } else {
    const ph       = document.createElement('span');
    ph.className   = 'card-thumb-placeholder';
    ph.textContent = '[TBC]';
    thumb.appendChild(ph);
  }

  /* Hover / centred preview, first match wins:
       1. an optional "Preview" column in shorts.csv / long.csv: a short muted clip (<video>, fastest)
       2. the link itself when it's a direct video file
       3. a YouTube link: the video plays muted in a small YouTube embed
     Attributes (not properties) so the carousel's cloneNode copies them.
     Nothing loads until it first plays (preload="none", no src yet). */
  const previewSrc = project.preview || (isDirectVideo(project.link) ? project.link : null);
  const previewYt  = !previewSrc && project.link ? parseYouTubeVideoId(project.link) : null;
  if (previewYt) {
    el.dataset.previewYt = previewYt;
    el.classList.add('has-preview');
  } else if (previewSrc) {
    const pv = document.createElement('video');
    pv.className = 'card-preview';
    pv.dataset.src = previewSrc;
    for (const attr of ['muted', 'loop', 'playsinline']) pv.setAttribute(attr, '');
    pv.setAttribute('preload', 'none');
    pv.setAttribute('aria-hidden', 'true');
    pv.tabIndex = -1;
    thumb.appendChild(pv);
    el.classList.add('has-preview');
  }

  const info = document.createElement('div');
  info.className = 'card-info';

  const title       = document.createElement('span');
  title.className   = 'card-title';
  title.textContent = project.title;

  /* One row: creator on the left, badge (if any) on the right. No view
     counts on cards: the stats strip at the top carries the total. */
  const byline = project.creator || '';
  const meta   = document.createElement('div');
  meta.className = 'card-meta';

  const creator       = document.createElement('span');
  creator.className   = 'card-creator';
  creator.textContent = byline;

  meta.append(creator);
  /* Optional extra tag from the CSVs, e.g. "badge": "Trial".
     "Promo" is gold, "Trial" is pink, "Scripted" is purple; any other
     badge is olive. */
  if (project.badge) {
    const badge       = document.createElement('span');
    const word        = String(project.badge).trim().toLowerCase();
    const badgeClass  = { promo: 'card-tag--promo', trial: 'card-tag--trial', scripted: 'card-tag--scripted' }[word] || 'card-tag--badge';
    badge.className   = `card-tag ${badgeClass}`;
    badge.textContent = project.badge;
    meta.append(badge);
  }
  info.append(title, meta);

  /* Long cards keep their optional description line */
  if (!isShort && project.desc) {
    const desc       = document.createElement('span');
    desc.className   = 'card-desc';
    desc.textContent = project.desc;
    info.appendChild(desc);
  }

  el.append(thumb, info);
  return el;
}

/* =====================================================
   CARD PREVIEWS: muted clip over the thumbnail
   Only on devices with a real hover (mouse / trackpad): plays while
   hovered, pauses and rewinds on leave. Phones and tablets get none:
   loading a video or YouTube embed while the carousel moves made them lag.
   Off with reduced motion (checked on each hover, so the footer switch
   applies at once). Clicks still go to the card (the video has
   pointer-events: none), so the player opens as before.
   ===================================================== */

const previews = {
  enabled: window.matchMedia('(hover: hover)').matches, /* real hover: mouse / trackpad */
  current: null, /* the card whose preview is playing */
};

/* YouTube preview: a muted, chrome-free embed made fresh each time (so
   "reset" is just removing it). Shown once it's been playing briefly, which
   skips YouTube's title overlay at the start. */
function startYouTubePreview(card) {
  const thumb = card.querySelector('.card-thumb');
  if (!thumb) return;
  const box = document.createElement('div');
  box.className = 'card-preview card-preview-yt';
  box.setAttribute('aria-hidden', 'true');
  const mount = document.createElement('div');
  box.appendChild(mount);
  thumb.appendChild(box);

  loadYouTubeApi().then(() => {
    if (previews.current !== card) { box.remove(); return; } /* moved on while loading */
    let revealTimer = null;
    const player = new YT.Player(mount, {
      videoId: card.dataset.previewYt,
      host: 'https://www.youtube-nocookie.com',
      playerVars: {
        autoplay: 1, mute: 1, controls: 0, disablekb: 1, fs: 0, rel: 0,
        playsinline: 1, iv_load_policy: 3, modestbranding: 1,
      },
      events: {
        onReady: e => { e.target.mute(); e.target.playVideo(); },
        onStateChange: e => {
          if (e.data === YT.PlayerState.PLAYING && !revealTimer) {
            revealTimer = setTimeout(() => {
              if (previews.current === card) box.classList.add('is-playing');
            }, 600);
          }
          if (e.data === YT.PlayerState.ENDED) { e.target.seekTo(0, true); e.target.playVideo(); } /* loop */
        },
      },
    });
    box._stop = () => { clearTimeout(revealTimer); try { player.destroy(); } catch {} };
  }).catch(() => box.remove()); /* API blocked: the thumbnail stays */
}

function startPreview(card) {
  if (previews.current === card) return;
  stopPreview();
  if (!card || reducedMotion()) return;
  if (card.dataset.previewYt) {
    previews.current = card;
    startYouTubePreview(card);
    return;
  }
  const video = card.querySelector('video.card-preview');
  if (!video) return;
  previews.current = card;
  if (!video.getAttribute('src')) video.src = video.dataset.src;
  /* Show only once frames arrive, so the thumbnail never flashes black */
  video.addEventListener('playing', () => {
    if (previews.current === card) video.classList.add('is-playing');
  }, { once: true });
  video.play().catch(() => {}); /* blocked or failed: the thumbnail stays */
}

function stopPreview() {
  const card = previews.current;
  previews.current = null;
  if (!card) return;
  card.querySelectorAll('.card-preview-yt').forEach(box => { box._stop?.(); box.remove(); });
  const video = card.querySelector('video.card-preview');
  if (!video) return;
  video.pause();
  video.classList.remove('is-playing');
  try { video.currentTime = 0; } catch {}
}

function initCardPreviews() {
  if (!previews.enabled) return;

  /* Mouse hover, delegated so carousel clones work too.
     Short delay so sweeping the mouse across a row doesn't load an
     embed for every card it passes */
  let hoverCard  = null;
  let hoverTimer = null;
  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return;
    const card = e.target.closest?.('.work-card.has-preview');
    if (!card || card === hoverCard) return;
    hoverCard = card;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => startPreview(card), 200);
  });
  document.addEventListener('pointerout', e => {
    if (!hoverCard || !hoverCard.contains(e.target) || hoverCard.contains(e.relatedTarget)) return;
    clearTimeout(hoverTimer);
    if (previews.current === hoverCard) stopPreview();
    hoverCard = null;
  });

  /* Background tab: stop */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPreview();
  });

  /* Reduced motion switched on mid-preview: stop it */
  onMotionChange(reduced => {
    if (!reduced) return;
    clearTimeout(hoverTimer);
    stopPreview();
  });
}

/* =====================================================
   WORK ROWS
   One row per format holding every video, in a new random order on every
   page load (shuffle()). A row only moves
   when the visitor swipes, scrolls, drags it with the mouse or presses
   the arrows; the arrows step whole cards and hide when everything fits.
   ===================================================== */
function renderWorkGroup(projects, type) {
  const group = document.getElementById(`work-${type}`);
  const row   = document.getElementById(`work-${type}-row`);
  const count = document.getElementById(`work-${type}-count`);
  if (!group || !row) return;

  row.innerHTML = '';
  if (!projects.length) { group.hidden = true; return; }

  shuffle(projects).forEach(p => {
    const li = el('li', 'work-item');
    li.appendChild(makeWorkCard(p, type));
    row.appendChild(li);
  });
  if (count) count.textContent = String(projects.length);
  group.hidden = false;
  initWorkRow(row, group.querySelectorAll('.work-arrow'));
}

function initWorkRow(row, arrows) {
  const [back, forward] = arrows;

  /* Arrow state, read on scroll / resize (one frame at most) */
  let queued = false;
  const update = () => {
    queued = false;
    const max = row.scrollWidth - row.clientWidth;
    const x   = row.scrollLeft;
    const scrollable = max > 2;
    arrows.forEach(btn => { btn.hidden = !scrollable; });
    if (back)    back.disabled    = x <= 2;
    if (forward) forward.disabled = x >= max - 2;
    row.classList.toggle('more-before', scrollable && x > 2);
    row.classList.toggle('more-after',  scrollable && x < max - 2);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  row.addEventListener('scroll', queue, { passive: true });
  new ResizeObserver(queue).observe(row);

  /* Arrows: step as many whole cards as fit, landing on a card edge */
  const step = dir => {
    const item = row.firstElementChild;
    if (!item) return;
    const gap  = parseFloat(getComputedStyle(row).columnGap) || 0;
    const unit = item.offsetWidth + gap;
    const per  = Math.max(1, Math.floor((row.clientWidth + gap) / unit));
    const to   = (Math.round(row.scrollLeft / unit) + dir * per) * unit;
    row.scrollTo({ left: to, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  arrows.forEach(btn => btn.addEventListener('click', () => step(Number(btn.dataset.dir))));

  /* Mouse drag (touch and trackpads scroll natively). A drag that moved
     doesn't count as a click, so it never opens the player. */
  let drag = null;
  let swallowClick = false;
  row.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = { x: e.clientX, left: row.scrollLeft, id: e.pointerId, moved: false };
  });
  row.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) {
      drag.moved = true;
      row.classList.add('is-dragging');
      row.setPointerCapture(drag.id);
      stopPreview();
    }
    if (drag.moved) row.scrollLeft = drag.left - dx;
  });
  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) {
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0); /* after this gesture's click */
    }
    drag = null;
    row.classList.remove('is-dragging');
  };
  row.addEventListener('pointerup', endDrag);
  row.addEventListener('pointercancel', endDrag);
  row.addEventListener('click', e => {
    if (!swallowClick) return;
    e.preventDefault();
    e.stopPropagation();
    swallowClick = false;
  }, true);
  row.addEventListener('dragstart', e => e.preventDefault()); /* no ghost image of links/thumbnails */

  update();
}


/* =====================================================
   SITE DATA (rates, contact links) — data/site.json
   ===================================================== */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* Details section: each rate is an export-queue item. Progress bars are
   sized by turnaroundDays relative to the longest preset, and fill once
   when the queue scrolls into view (CSS shows them full with reduced motion). */
function renderRates(rates) {
  const queue = document.getElementById('rates-row');
  if (!queue) return;
  queue.innerHTML = '';

  const count = document.getElementById('queue-count');
  if (count) count.textContent = `${rates.length} ITEM${rates.length === 1 ? '' : 'S'}`;

  const maxDays = Math.max(1, ...rates.map(r => Number(r.turnaroundDays) || 0));

  rates.forEach((rate, i) => {
    const item = el('li', 'queue-item');
    item.style.setProperty('--i', i);

    const icon = el('span', 'queue-icon', '▶');
    icon.setAttribute('aria-hidden', 'true');
    item.append(icon, el('h3', 'queue-name', rate.name));
    if (rate.format)   item.appendChild(el('span', 'queue-format', rate.format));
    if (rate.price)    item.appendChild(el('span', 'queue-price', rate.price));
    if (rate.includes) item.appendChild(el('p', 'queue-includes', rate.includes));

    if (rate.turnaround) {
      const days = Number(rate.turnaroundDays) || 0;
      const bar  = el('span', 'queue-progress');
      bar.setAttribute('aria-hidden', 'true'); // the turnaround text says the same
      const fill = el('span', 'queue-progress-fill');
      fill.style.setProperty('--fill', days ? days / maxDays : 1);
      bar.appendChild(fill);

      const turn = el('span', 'queue-turnaround');
      turn.append(el('span', 'sr-only', 'Turnaround: '), rate.turnaround);
      item.append(bar, turn);
    }
    queue.appendChild(item);
  });

  // Fill the bars once, the first time the queue is on screen
  const panel = queue.closest('.queue-panel');
  if (!panel || !('IntersectionObserver' in window)) { panel?.classList.add('is-playing'); return; }
  const obs = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) {
      panel.classList.add('is-playing');
      obs.disconnect();
    }
  }, { threshold: 0.4 });
  obs.observe(panel);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const CONTACT_TYPES = {
  email: {
    label: 'EMAIL', name: 'Email', external: false,
    href: v => `mailto:${v}`, handle: v => v,
    icon: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z',
  },
  x: {
    label: 'X / TWITTER', name: 'X', external: true,
    href: v => `https://x.com/${v}`, handle: v => '@' + v,
    icon: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.73-8.835L1.254 2.25H8.08l4.26 5.634 5.904-5.634zm-1.161 17.52h1.833L7.084 4.126H5.117z',
  },
  discord: {
    label: 'DISCORD', name: 'Discord', external: true,
    /* No "add friend" link exists, so clicking copies the username.
       With a numeric "id" in site.json the toast offers the profile link. */
    copy: true,
    href:    () => null, /* never navigates: a new tab would steal focus and block the copy */
    profile: (v, c) => c?.id ? `https://discord.com/users/${c.id}` : null,
    handle: v => '@' + v,
    icon: 'M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.03.054a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z',
  },
  youtube: {
    label: 'YOUTUBE', name: 'YouTube', external: true,
    href: v => `https://www.youtube.com/@${v}`, handle: v => '@' + v,
    icon: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
  },
};

function makeLink(type, value, className, contact) {
  const href = type.href(value, contact);
  const a    = href ? el('a', className) : el('button', className);
  if (href) {
    a.href = href;
    if (type.external) {
      a.target = '_blank';
      a.rel    = 'noopener noreferrer';
    }
  } else {
    a.type = 'button';
  }
  if (type.copy) {
    const profile = type.profile?.(value, contact);
    a.addEventListener('click', () => {
      copyText(value).then(ok => showToast(
        ok ? `Copied ${value}. Add me on ${type.name}!` : `My ${type.name}: ${value}`,
        profile ? { href: profile, label: 'Open profile ↗' } : null));
    });
  }
  return a;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* Older browsers / non-secure contexts (e.g. plain http) */
    try {
      const ta = el('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length); /* iOS */
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }
}

function showToast(message, action) {
  let toast = document.getElementById('toast');
  if (!toast) {
    toast = el('div', 'toast');
    toast.id = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
    /* Keep it up while the pointer is on it (so the link can be clicked) */
    toast.addEventListener('mouseenter', () => clearTimeout(showToast.timer));
    toast.addEventListener('mouseleave', () => hideToastSoon(toast, 1500));
  }
  toast.innerHTML = '';
  toast.appendChild(el('span', null, message));
  if (action) {
    const link  = el('a', 'toast-action', action.label);
    link.href   = action.href;
    link.target = '_blank';
    link.rel    = 'noopener noreferrer';
    toast.appendChild(link);
  }
  toast.classList.add('is-visible');
  hideToastSoon(toast, action ? 6000 : 2800);
}

function hideToastSoon(toast, ms) {
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('is-visible'), ms);
}

/* Umami: one "Contact click" event, split by type (email/x/discord/youtube)
   and where on the page it was clicked (header/footer) */
function tagContact(node, type, location) {
  node.setAttribute('data-umami-event', 'Contact click');
  node.setAttribute('data-umami-event-type', type);
  node.setAttribute('data-umami-event-location', location);
}

function renderContacts(contacts) {
  const icons = ['header-socials', 'footer-socials']
    .map(id => document.getElementById(id)).filter(Boolean);
  icons.forEach(nav => { nav.innerHTML = ''; });

  contacts.forEach(contact => {
    const { type: key, value, header } = contact;
    const type = CONTACT_TYPES[key];
    if (!type || !value) return;
    const handle = type.handle(value);
    const newTab = type.copy
      ? ' (copies username)'
      : (type.external ? ' (opens in new tab)' : '');

    /* Icon links: footer gets all of them; the header only those with
       "header": true in data/site.json */
    icons.forEach(nav => {
      if (nav.id === 'header-socials' && !header) return;
      const a = makeLink(type, value, 'social-icon', contact);
      tagContact(a, key, nav.id === 'header-socials' ? 'header' : 'footer');
      a.setAttribute('aria-label', `${type.name}, ${handle}${newTab}`);
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', type.icon);
      svg.appendChild(path);
      a.appendChild(svg);
      /* Footer: icon + handle written out (header stays icon-only) */
      if (nav.id === 'footer-socials') {
        a.appendChild(el('span', 'footer-contact-handle', handle));
        if (type.copy) a.appendChild(el('span', 'footer-contact-note', 'click to copy'));
      }
      nav.appendChild(a);
    });

    /* Buttons already in the page (the contact section's Discord button):
       same copy + toast behaviour as the icons */
    if (type.copy) {
      document.querySelectorAll(`[data-copy-contact="${key}"]`).forEach(btn => {
        btn.setAttribute('aria-label', `${type.name}: ${value} (copies username)`);
        const profile = type.profile?.(value, contact);
        btn.addEventListener('click', () => {
          copyText(value).then(ok => showToast(
            ok ? `Copied ${value}. Add me on ${type.name}!` : `My ${type.name}: ${value}`,
            profile ? { href: profile, label: 'Open profile ↗' } : null));
        });
      });
    }
  });
}


function renderBrief(items) {
  const wrap = document.getElementById('brief');
  const list = document.getElementById('brief-list');
  if (!wrap || !list || !items.length) return;
  list.innerHTML = '';
  items.forEach(item => {
    const li = el('li');
    li.append(el('strong', null, item.label));
    if (item.detail) li.append(el('span', null, item.detail));
    list.appendChild(li);
  });
  wrap.hidden = false;
}

function renderTos(groups, summary, updated) {
  const panel = document.getElementById('tos');
  const list  = document.getElementById('tos-list');
  if (!panel || !list) return;
  list.innerHTML = '';
  let n = 0;
  groups.forEach(({ heading, items }) => {
    if (!heading || !items?.length) return;
    n += 1;
    const group = el('li', 'tos-group');
    const head  = el('h4', 'tos-heading');
    head.append(el('span', 'tos-num', String(n)), heading);
    const ol = el('ol', 'tos-items');
    items.forEach((item, i) => {
      const li = el('li');
      li.append(el('span', 'tos-num', `${n}.${i + 1}`), el('span', null, item));
      ol.appendChild(li);
    });
    group.append(head, ol);
    list.appendChild(group);
  });

  const sum = document.getElementById('tos-summary');
  if (sum && summary) { sum.textContent = summary; sum.hidden = false; }
  const upd = document.getElementById('tos-updated');
  if (upd && updated) { upd.textContent = `UPDATED ${updated.toUpperCase()}`; upd.hidden = false; }
  panel.hidden = !list.children.length;
  /* Footer "Terms" link only when there's a panel to jump to */
  const link = document.getElementById('footer-terms');
  if (link) link.hidden = panel.hidden;
}

function renderPrivacy(privacy) {
  const panel = document.getElementById('privacy');
  const list  = document.getElementById('privacy-list');
  if (!panel || !list || !privacy?.sections?.length) return;
  list.innerHTML = '';
  privacy.sections.forEach(({ heading, text }) => {
    if (!heading || !text) return;
    const block = el('div', 'privacy-block');
    block.append(el('h4', 'tos-heading', heading), el('p', null, text));
    list.appendChild(block);
  });
  const updated = document.getElementById('privacy-updated');
  if (updated && privacy.updated) updated.textContent = `UPDATED ${privacy.updated.toUpperCase()}`;
  /* Footer "Privacy" link only when there's a notice to open */
  const link = document.getElementById('footer-privacy');
  if (link) link.hidden = !list.children.length;
}

/* Privacy pop-up: footer link (#privacy) opens it; ×, Esc or a click
   outside closes it. Visiting nxrnt.com/#privacy opens it directly. */
function initPrivacyDialog() {
  const dialog = document.getElementById('privacy');
  if (!dialog || typeof dialog.showModal !== 'function') return;

  const open = () => { if (!dialog.open) dialog.showModal(); };
  document.querySelectorAll('a[href="#privacy"]').forEach(a =>
    a.addEventListener('click', e => { e.preventDefault(); open(); }));
  dialog.querySelector('[data-close-dialog]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

  if (location.hash === '#privacy') open();
}

function renderFaq(faq) {
  const panel = document.getElementById('faq-panel');
  const list  = document.getElementById('faq-list');
  if (!panel || !list || !faq.length) return;
  list.innerHTML = '';

  /* Optional "group" on each entry: consecutive entries with the same group
     sit under one small heading. No group = no heading. */
  let group = null;
  let n = 0;
  faq.forEach(({ q, a, group: g }) => {
    if (!q || !a) return;
    if (g && g !== group) list.appendChild(el('h4', 'faq-group', g));
    group = g || null;
    n += 1;

    const item    = el('details', 'faq-item');
    const summary = el('summary');
    summary.append(el('span', 'faq-num', 'Q' + String(n).padStart(2, '0')), el('span', 'faq-q', q));
    /* "FAQ open": which questions people actually need answered */
    summary.addEventListener('click', () => {
      if (!item.open) trackEvent('FAQ open', { question: q });
    });
    item.append(summary, el('p', 'faq-a', a));
    if (n === 1) item.open = true; /* the trial answer, shown without a click */
    list.appendChild(item);
  });
  panel.hidden = !n;
}

/* Testimonials — data/testimonials.json. Panel stays hidden while empty.
   With "channel" set to a YouTube URL, name / subs / pfp / link are fetched
   like the client carousel. Anything filled in by hand wins over the API.
   Optional "history": a short line under the name about the working
   relationship, e.g. "2025–26 · Back since Dec 2026" for a returning client. */
const PLAY_ICON = 'M8 5v14l11-7z';

function makeTestimonial(t, ch) {
  const name   = t.name   || ch?.name || placeholderClient(t.channel).name;
  const role   = t.role   || ch?.subs || '';
  const pfp    = t.avatar || ch?.pfp  || blankAvatarSrc;
  const link   = t.link   || t.channel || null;

  const fig = el('figure', 'testimonial');
  fig.dataset.creator = name.toLowerCase();

  /* Header: who said it, how big they are, how long we've worked together */
  const cap    = el('figcaption');
  const avatar = el('div', 'testimonial-avatar');
  if (pfp) {
    const img = el('img');
    img.src = pfp; img.alt = ''; img.width = 48; img.height = 48; img.loading = 'lazy';
    avatar.appendChild(img);
  } else {
    avatar.textContent = name.replace(/^@/, '').slice(0, 2).toUpperCase();
  }
  const who   = el('div', 'testimonial-who');
  const label = link ? el('a', 'testimonial-name', name) : el('span', 'testimonial-name', name);
  if (link) { label.href = link; label.target = '_blank'; label.rel = 'noopener noreferrer'; }
  who.appendChild(label);
  if (role) who.appendChild(el('span', 'testimonial-role', role));
  cap.append(avatar, who);
  if (t.history) cap.appendChild(el('span', 'testimonial-history', t.history));

  /* Quote, with the optional "highlight" phrase marked */
  const quote = el('blockquote');
  const p     = el('p');
  const text  = String(t.quote);
  const at    = t.highlight ? text.indexOf(t.highlight) : -1;
  if (at >= 0) {
    p.append('“' + text.slice(0, at), el('mark', null, t.highlight), text.slice(at + t.highlight.length) + '”');
  } else {
    p.textContent = `“${text}”`;
  }
  quote.appendChild(p);

  /* Actions: the original message, and (added once the work rows exist,
     linkTestimonialsToWork) the edit I made them */
  const actions = el('div', 'testimonial-actions');
  if (t.screenshot) {
    const btn = el('button', 'testimonial-shot-btn', 'Original message');
    btn.type = 'button';
    btn.setAttribute('aria-label', `See ${name}'s original message`);
    btn.addEventListener('click', () => openTestimonialShot(t.screenshot, name));
    actions.appendChild(btn);
  }

  fig.append(cap, quote, actions);
  return fig;
}

/* "Watch my edit for DukTV": opens that creator's most-viewed playable card
   in the player. Runs after the work rows are built; testimonials whose
   creator has no card get no button. */
function linkTestimonialsToWork() {
  document.querySelectorAll('.testimonial[data-creator]').forEach(fig => {
    const actions = fig.querySelector('.testimonial-actions');
    if (!actions || actions.querySelector('.testimonial-watch')) return;
    const cards = [...document.querySelectorAll('.work-card[data-player]')]
      .filter(c => c.dataset.creator === fig.dataset.creator);
    if (!cards.length) return;
    const best = cards.reduce((a, b) => (Number(b.dataset.views) > Number(a.dataset.views) ? b : a));
    const name = fig.querySelector('.testimonial-name')?.textContent || 'them';

    const btn = el('button', 'testimonial-watch');
    btn.type = 'button';
    const svg  = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', PLAY_ICON);
    svg.appendChild(path);
    btn.append(svg, `Watch my edit for ${name}`);
    btn.addEventListener('click', () => openPlayer(best, 'testimonial', btn));
    actions.prepend(btn);
  });
}

/* Screenshot pop-up: ×, Esc or a click outside closes it */
function openTestimonialShot(src, name) {
  const dialog = document.getElementById('testimonial-shot');
  const img    = document.getElementById('testimonial-shot-img');
  if (!dialog || !img) return;
  if (typeof dialog.showModal !== 'function') { window.open(src, '_blank', 'noopener'); return; }

  img.src = src;
  img.alt = `Screenshot of the original testimonial from ${name}`;
  if (!dialog.dataset.bound) {
    dialog.dataset.bound = '1';
    dialog.querySelector('[data-close-dialog]')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  }
  if (!dialog.open) dialog.showModal();
}

async function renderTestimonials(items) {
  const panel = document.getElementById('testimonials-panel');
  const list  = document.getElementById('testimonials');
  if (!panel || !list) return;

  /* "link" pointing at a YouTube channel works the same as "channel" */
  const isYouTubeChannel = url => {
    try { return /(^|\.)youtube\.com$/.test(new URL(url).hostname) && !!parseChannelUrl(url); }
    catch { return false; }
  };
  const normalised = items.map(t =>
    (t && !t.channel && t.link && isYouTubeChannel(t.link)) ? { ...t, channel: t.link } : t);

  /* "template": true entries are never shown */
  const valid = normalised.filter(t => t?.quote && (t.name || t.channel) && !t.template);
  const draw  = channels => {
    list.innerHTML = '';
    valid.forEach((t, i) => {
      const li = el('li', 'work-item testimonial-item');
      li.appendChild(makeTestimonial(t, channels[i]));
      list.appendChild(li);
    });
    initWorkRow(list, panel.querySelectorAll('.work-arrow'));
  };

  panel.hidden = !valid.length;
  await blankAvatarCheck;
  draw(valid.map(t => t.channel ? lookupChannel(t.channel) : null));
}


/* =====================================================
   WORK-IN-PROGRESS NOTICE — data/site.json "notice"
   ===================================================== */

function initNotice(notice) {
  if (!notice?.active || !notice.text) return;
  try { if (sessionStorage.getItem('notice-dismissed')) return; } catch {}

  const box = el('div', 'wip-notice');
  box.setAttribute('role', 'note');
  const label = el('span', 'wip-label', notice.label || 'WIP');
  label.prepend(el('span', 'wip-dot'));
  const close = el('button', 'wip-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss notice');
  close.addEventListener('click', () => {
    box.remove();
    try { sessionStorage.setItem('notice-dismissed', '1'); } catch {}
  });
  box.append(label, el('span', 'wip-text', notice.text), close);
  document.body.appendChild(box);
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
  /* Hours, minutes and seconds always show, even at 0 (27d 0h 35m 50s),
     so the banner never changes shape. Only days drop off when 0. */
  return (day ? day + 'd ' : '') + hr + 'h ' + min + 'm ' + sec + 's';
}

function initSaleBanner(sale) {
  const banner = document.getElementById('sale-banner');
  /* The deploy may have reserved the bar's space (class="has-sale" on
     <html>, see scripts/mark-sale.mjs): give it back if there's no banner */
  const hide = () => {
    banner?.classList.remove('active');
    document.documentElement.classList.remove('has-sale');
  };
  if (!banner || !sale?.active || sessionStorage.getItem('sale-dismissed')) return hide();

  /* Once "ends" has passed the banner is gone, even with "active": true */
  const endDate = sale.ends ? parseLondonDatetime(sale.ends) : null;
  if (endDate && endDate <= new Date()) return hide();

  const label       = document.createElement('span');
  label.className   = 'sale-label';
  label.textContent = sale.label || 'SALE';

  const text       = document.createElement('span');
  text.className   = 'sale-text';
  text.textContent = sale.text || '';

  banner.append(label, text);

  /* Optional "note" in sale.json (e.g. doesn't stack with the trial):
     desktop only, the bar is one fixed line */
  if (sale.note) banner.appendChild(el('span', 'sale-note', sale.note));

  if (endDate) {
    const ends     = document.createElement('span');
    ends.className = 'sale-ends';
    banner.appendChild(ends);

    const tick = () => {
      const remaining = endDate - new Date();
      if (remaining <= 0) {
        /* Time's up while the page is open: hide the banner */
        clearInterval(timer);
        hide();
        return;
      }
      ends.textContent = 'Ends in ' + formatCountdown(remaining);
    };
    const timer = setInterval(tick, 1000);
    tick();
  }

  const close     = document.createElement('button');
  close.className = 'sale-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.addEventListener('click', () => {
    hide();
    sessionStorage.setItem('sale-dismissed', '1');
  });
  banner.appendChild(close);

  banner.classList.add('active');
}

/* Keep --top-offset in sync so anchor scrolls clear the full sticky bar
   (header + sale banner). A ResizeObserver hands over the new height after
   layout, so there's no read-after-write forced reflow. */
function initTopOffset() {
  const siteTop = document.querySelector('.site-top');
  if (!siteTop) return;
  new ResizeObserver(([entry]) => {
    const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.target.offsetHeight;
    document.documentElement.style.setProperty('--top-offset', `${Math.round(h)}px`);
  }).observe(siteTop);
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
   VIDEO PLAYER (work cards)
   ===================================================== */

/* Custom player: YouTube (IFrame API, native controls hidden) or a video
   file, both driven by the same site-styled control bar.               */

const ICON_PLAY     = 'M8 5v14l11-7z';
const ICON_PAUSE    = 'M6 19h4V5H6v14zm8-14v14h4V5h-4z';
const ICON_REPLAY   = 'M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z';
const ICON_FS       = 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z';
const ICON_FS_EXIT  = 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z';
const TC_FPS        = 30;

function setIcon(btn, d) {
  let path = btn.querySelector('path');
  if (!path) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path = document.createElementNS(SVG_NS, 'path');
    svg.appendChild(path);
    btn.appendChild(svg);
  }
  path.setAttribute('d', d);
}

/* Seconds → HH:MM:SS:FF (editor-style timecode) */
function toTimecode(sec) {
  sec = Math.max(0, sec || 0);
  const f = Math.floor((sec % 1) * TC_FPS);
  const t = Math.floor(sec);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}:${pad(f)}`;
}

/* Load the YouTube IFrame API once, on first use */
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (!loadYouTubeApi.promise) {
    loadYouTubeApi.promise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
      const script   = document.createElement('script');
      script.src     = 'https://www.youtube.com/iframe_api';
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return loadYouTubeApi.promise;
}

/* Both adapters expose the same small interface to the control bar */
function youTubeAdapter(host, id, onChange) {
  const mount = document.createElement('div');
  host.appendChild(mount);
  let player = null;
  let muted  = false;
  let state  = -1; /* YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued */

  const ready = loadYouTubeApi().then(() => new Promise(resolve => {
    player = new YT.Player(mount, {
      videoId: id,
      host: 'https://www.youtube-nocookie.com',
      playerVars: {
        autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0,
        playsinline: 1, iv_load_policy: 3, modestbranding: 1,
      },
      events: {
        onReady: () => { player.playVideo(); resolve(); onChange(); },
        onStateChange: e => {
          state = e.data;
          if (state === 0) { player.seekTo(0, true); player.pauseVideo(); } /* skip YouTube's end screen */
          onChange();
        },
      },
    });
  }));

  return {
    ready,
    play:     () => player?.playVideo?.(),
    pause:    () => player?.pauseVideo?.(),
    paused:   () => state !== 1 && state !== 3,
    ended:    () => state === 0,
    time:     () => player?.getCurrentTime?.() || 0,
    duration: () => player?.getDuration?.() || 0,
    seek:     t  => player?.seekTo?.(t, true),
    muted:    () => muted,
    setMuted: m  => { muted = m; m ? player?.mute?.() : player?.unMute?.(); onChange(); },
    destroy:  () => { try { player?.destroy?.(); } catch {} },
  };
}

function fileAdapter(host, src, onChange) {
  const v = document.createElement('video');
  v.src = src; v.autoplay = true; v.playsInline = true; v.preload = 'auto';
  ['play', 'pause', 'timeupdate', 'durationchange', 'volumechange', 'ended', 'seeked']
    .forEach(ev => v.addEventListener(ev, onChange));
  v.addEventListener('ended', () => { v.currentTime = 0; });
  host.appendChild(v);
  return {
    ready:    Promise.resolve(),
    play:     () => v.play().catch(() => {}),
    pause:    () => v.pause(),
    paused:   () => v.paused,
    ended:    () => v.ended,
    time:     () => v.currentTime,
    duration: () => v.duration || 0,
    seek:     t  => { v.currentTime = t; },
    muted:    () => v.muted,
    setMuted: m  => { v.muted = m; },
    destroy:  () => { v.pause(); v.removeAttribute('src'); v.load(); },
  };
}

const playerState = { media: null, timer: null, scrubbing: false };

function playerEls() {
  const $ = id => document.getElementById(id);
  return {
    dialog: $('player'), stage: $('player-stage'), media: $('player-media'),
    overlay: $('player-overlay'), play: $('player-play'), mute: $('player-mute'),
    fs: $('player-fs'), scrub: $('player-scrub'), time: $('player-time'),
    duration: $('player-duration'), title: $('player-title'), external: $('player-external'),
  };
}

function renderPlayer() {
  const m = playerState.media;
  if (!m) return;
  const els    = playerEls();
  const paused = m.paused();
  const dur    = m.duration();
  const t      = m.time();

  setIcon(els.play, paused ? ICON_PLAY : ICON_PAUSE);
  els.play.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  els.overlay.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  els.overlay.classList.toggle('is-paused', paused);

  setIcon(els.mute, m.muted() ? ICON_MUTED : ICON_UNMUTED);
  els.mute.setAttribute('aria-label', m.muted() ? 'Unmute' : 'Mute');

  const fsOn = !!document.fullscreenElement;
  setIcon(els.fs, fsOn ? ICON_FS_EXIT : ICON_FS);
  els.fs.setAttribute('aria-label', fsOn ? 'Exit fullscreen' : 'Fullscreen');

  els.time.textContent     = toTimecode(t);
  els.duration.textContent = toTimecode(dur);
  if (!playerState.scrubbing) {
    els.scrub.value = dur ? Math.round((t / dur) * 1000) : 0;
  }
  els.scrub.style.setProperty('--progress', (els.scrub.value / 10) + '%');
  els.scrub.setAttribute('aria-valuetext', `${toTimecode(t)} of ${toTimecode(dur)}`);
}

function togglePlay() {
  const m = playerState.media;
  if (!m) return;
  m.paused() ? m.play() : m.pause();
}

/* Opens a work card's video in the on-page player.
   Returns false if the card has nothing playable (caller falls back to the link). */
/* The playable cards in the same row as `card`, for the player's
   previous / next buttons */
const playerSiblings = card =>
  [...(card.closest('.work-row')?.querySelectorAll('.work-card[data-player]') ?? [card])];

function renderPlayerSteps(card) {
  const list = playerSiblings(card);
  const i    = list.indexOf(card);
  const prev = document.getElementById('player-prev');
  const next = document.getElementById('player-next');
  if (prev) prev.disabled = i <= 0;
  if (next) next.disabled = i < 0 || i >= list.length - 1;
}

function stepPlayer(dir) {
  const list = playerSiblings(playerState.card);
  const card = list[list.indexOf(playerState.card) + dir];
  if (card) openPlayer(card, dir < 0 ? 'previous' : 'next');
}

function openPlayer(card, via, returnTo = null) {
  const els = playerEls();
  if (!els.dialog || !card?.dataset.player || typeof els.dialog.showModal !== 'function') return false;

  const { player, src, format, title } = card.dataset;
  trackEvent('Project card click', via ? { title: title || src, format, via } : { title: title || src, format });
  playerState.card = card;
  /* Opened from outside the rows (a testimonial): focus goes back there */
  if (!els.dialog.open) playerState.returnTo = returnTo;
  stopPreview(); /* card previews stay quiet while the player is open */
  closePlayerMedia();
  els.dialog.classList.toggle('player--short',  format === 'short');
  els.dialog.classList.toggle('player--square', format === 'square');

  playerState.media = player === 'youtube'
    ? youTubeAdapter(els.media, src, renderPlayer)
    : fileAdapter(els.media, src, renderPlayer);
  playerState.media.ready.catch(() => {
    /* API blocked (e.g. by an extension): fall back to the plain link */
    els.dialog.close();
    window.open(card.href, '_blank', 'noopener');
  });

  /* YouTube has no timeupdate event, so poll while open */
  playerState.timer = setInterval(renderPlayer, 100);

  els.title.textContent    = title || 'Video';
  els.external.href        = card.href;
  els.external.innerHTML = '';
  els.external.append(
    el('span', 'player-external-long', player === 'youtube' ? 'Watch on ' : 'Open '),
    player === 'youtube' ? 'YouTube ↗' : 'file ↗');
  els.fs.hidden = !document.fullscreenEnabled; /* e.g. iPhone Safari */

  /* Don't talk over the showreel */
  const reel = document.querySelector('.showreel-video');
  if (reel) reel.muted = true;

  renderPlayerSteps(card);
  if (!els.dialog.open) els.dialog.showModal();
  els.play.focus();
  renderPlayer();
  return true;
}

function closePlayerMedia() {
  clearInterval(playerState.timer);
  playerState.media?.destroy();
  playerState.media = null;
  const media = document.getElementById('player-media');
  if (media) media.innerHTML = '';
}

function initPlayer() {
  const els = playerEls();
  if (!els.dialog) return;

  els.dialog.addEventListener('close', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    closePlayerMedia();
    /* After stepping through videos, focus the card last played (not the
       one that opened the player); focusing scrolls its row to it */
    const card = playerState.returnTo || playerState.card;
    playerState.returnTo = null;
    if (card?.isConnected && card.offsetParent) card.focus();
  });
  document.getElementById('player-prev')?.addEventListener('click', () => stepPlayer(-1));
  document.getElementById('player-next')?.addEventListener('click', () => stepPlayer(1));
  document.getElementById('player-close')?.addEventListener('click', () => els.dialog.close());

  /* Click on the dark backdrop (outside the box) closes */
  els.dialog.addEventListener('click', e => { if (e.target === els.dialog) els.dialog.close(); });

  els.overlay.addEventListener('click', togglePlay);
  els.play.addEventListener('click', togglePlay);
  els.mute.addEventListener('click', () => {
    const m = playerState.media;
    if (m) { m.setMuted(!m.muted()); renderPlayer(); }
  });
  els.fs.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else els.stage.requestFullscreen?.().catch(() => {});
  });
  document.addEventListener('fullscreenchange', renderPlayer);

  /* Scrubbing: preview while dragging, seek on release */
  els.scrub.addEventListener('input', () => {
    playerState.scrubbing = true;
    const m = playerState.media;
    if (!m) return;
    const t = (els.scrub.value / 1000) * m.duration();
    els.time.textContent = toTimecode(t);
    els.scrub.style.setProperty('--progress', (els.scrub.value / 10) + '%');
  });
  els.scrub.addEventListener('change', () => {
    const m = playerState.media;
    if (m) m.seek((els.scrub.value / 1000) * m.duration());
    playerState.scrubbing = false;
  });

  /* Keyboard: Space/K play, ←/→ 5s, M mute, F fullscreen */
  els.dialog.addEventListener('keydown', e => {
    const m = playerState.media;
    if (!m || e.metaKey || e.ctrlKey || e.altKey) return;
    const onScrub = e.target === els.scrub;
    switch (e.key.toLowerCase()) {
      case ' ':
      case 'k':
        if (e.target.tagName === 'BUTTON' && e.key === ' ') return; /* buttons handle Space themselves */
        e.preventDefault(); togglePlay(); break;
      case 'arrowleft':
        if (onScrub) return;
        e.preventDefault(); m.seek(Math.max(0, m.time() - 5)); break;
      case 'arrowright':
        if (onScrub) return;
        e.preventDefault(); m.seek(Math.min(m.duration(), m.time() + 5)); break;
      case 'm':
        m.setMuted(!m.muted()); renderPlayer(); break;
      case 'f':
        if (!els.fs.hidden) els.fs.click(); break;
    }
  });

  /* Click or tap on a playable card opens the player instead of a new tab.
     Clicks that end a carousel drag arrive here already defaultPrevented. */
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const card = e.target.closest('.work-card[data-player]');
    if (card && openPlayer(card)) e.preventDefault();
  });
}


/* =====================================================
   SHOWREEL
   ===================================================== */

/* Mute toggle — muted by default (browsers block autoplay with sound). */
const ICON_MUTED   = 'M3 9v6h4l5 5V4L7 9H3zm13.59 3L19 9.59 17.59 8.17 15.17 10.6 12.76 8.17 11.34 9.59 13.76 12l-2.42 2.41 1.42 1.42 2.41-2.42 2.42 2.42L19 14.41 16.59 12z';
const ICON_UNMUTED = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z';

function initShowreelMute(video) {
  const btn = document.querySelector('.showreel-mute');
  if (!btn) return;

  const svg  = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  svg.appendChild(path);
  btn.appendChild(svg);

  const render = () => {
    const muted = video.muted;
    path.setAttribute('d', muted ? ICON_MUTED : ICON_UNMUTED);
    btn.setAttribute('aria-label', muted ? 'Unmute showreel' : 'Mute showreel');
    btn.setAttribute('aria-pressed', String(!muted));
  };

  video.muted = true;
  render();
  /* visibility is managed by initShowreel */

  /* Click anywhere on the video (the button included, via bubbling) toggles
     sound. The pause button stops its own clicks from reaching here. */
  const frame = btn.closest('.showreel-placeholder');
  (frame || btn).addEventListener('click', () => {
    video.muted = !video.muted;
    if (!video.muted) trackEvent('Showreel unmute');
    if (!video.muted && video.paused && video.autoplay) video.play().catch(() => {});
  });
  video.addEventListener('volumechange', render); /* stays right if native controls are used */

  /* Re-mute after each full play-through. A looping video never fires
     "ended", so the loop is handled here instead (the HTML loop attribute
     stays as a fallback in case this script doesn't run). */
  video.loop = false;
  video.addEventListener('ended', () => {
    video.muted = true;
    if (video.autoplay) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  });

  /* Mute as soon as the video scrolls out of view */
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      entries.forEach(e => { if (!e.isIntersecting && !video.muted) video.muted = true; });
    }).observe(frame || video);
  }
}

function initShowreel() {
  const video = document.querySelector('.showreel-video');
  if (!video) return;

  const src = video.dataset.src;
  if (!src) return;

  initShowreelMute(video);
  initShowreelPause(video);

  const pauseBtn = document.querySelector('.showreel-pause');
  const muteBtn  = document.querySelector('.showreel-mute');
  const overlay  = document.querySelector('.showreel-poster-overlay');

  const hidePosterOverlay = () => {
    if (!overlay) return;
    overlay.style.transition = 'opacity 300ms';
    overlay.style.opacity = '0';
    setTimeout(() => { overlay.hidden = true; }, 300);
  };

  /* Case 5: video fails to load — keep poster visible, hide all controls */
  let failed = false;
  video.addEventListener('error', () => {
    failed = true;
    if (pauseBtn) pauseBtn.hidden = true;
    if (muteBtn)  muteBtn.hidden  = true;
    if (overlay) { overlay.style.transition = ''; overlay.style.opacity = '1'; overlay.hidden = false; }
  });

  const saveData   = !!navigator.connection?.saveData;
  const slowConn   = ['2g', 'slow-2g'].includes(navigator.connection?.effectiveType ?? '');
  const noAutoplay = () => reducedMotion() || saveData || slowConn;

  /* The video file loads only when it's about to play */
  const ensureSrc = () => {
    if (video.getAttribute('src')) return;
    video.src = src;
    video.load();
  };
  /* Capture phase: runs before initShowreelPause's play(), so the src is
     set before the browser tries to play */
  if (pauseBtn) pauseBtn.addEventListener('click', ensureSrc, { capture: true });

  /* Fade out the poster and show both buttons once it actually plays */
  video.addEventListener('playing', () => {
    hidePosterOverlay();
    if (pauseBtn) pauseBtn.hidden = false;
    if (muteBtn)  muteBtn.hidden  = false;
  }, { once: true });

  /* Autoplay (muted): never with reduced motion or a data-saving / slow
     connection, and never after the visitor paused it themselves */
  const autoplay = () => {
    if (failed || noAutoplay() || video.dataset.userPaused === 'true') return;
    ensureSrc();
    video.play().catch(() => {});
  };

  /* No autoplay: show only the play button (it renders ▶ while paused) */
  if (noAutoplay() && pauseBtn) pauseBtn.hidden = false;

  /* Defer load until after window load + first idle moment (Safari fallback: setTimeout 0) */
  window.addEventListener('load', () => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(autoplay, { timeout: 2000 });
    } else {
      setTimeout(autoplay, 0); /* Safari doesn't have requestIdleCallback */
    }
  });

  /* Motion switched: reduced → pause and show the play button;
     full → play again (autoplay() skips it if the visitor paused it) */
  onMotionChange(reduced => {
    if (reduced) {
      if (!video.paused) { video.autoplay = false; video.pause(); }
      if (pauseBtn && !failed) pauseBtn.hidden = false;
    } else if (video.paused && document.readyState === 'complete') {
      autoplay();
    }
  });
}

/* Pause / play button (WCAG 2.2.2: moving content needs a pause control) */
const ICON_SR_PLAY  = 'M8 5v14l11-7z';
const ICON_SR_PAUSE = 'M6 19h4V5H6v14zm8-14v14h4V5h-4z';

function initShowreelPause(video) {
  const btn = document.querySelector('.showreel-pause');
  if (!btn) return;

  const svg  = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  svg.appendChild(path);
  btn.appendChild(svg);

  const render = () => {
    const paused = video.paused;
    path.setAttribute('d', paused ? ICON_SR_PLAY : ICON_SR_PAUSE);
    btn.setAttribute('aria-label', paused ? 'Play showreel' : 'Pause showreel');
  };

  btn.addEventListener('click', e => {
    e.stopPropagation(); /* the frame's own click toggles sound, not playback */
    /* userPaused: the visitor's own choice, so turning motion back on
       doesn't restart a showreel they paused (see initShowreel) */
    if (video.paused) { video.dataset.userPaused = 'false'; video.autoplay = true; video.play().catch(() => {}); }
    else              { video.dataset.userPaused = 'true'; video.autoplay = false; video.pause(); }
  });
  ['play', 'pause'].forEach(ev => video.addEventListener(ev, render));
  render();
  /* visibility is managed by initShowreel */
}


/* =====================================================
   SCROLL PLAYHEAD
   ===================================================== */

function initPlayhead() {
  const bar = document.querySelector('.playhead');
  if (!bar) return;
  /* Cache scrollHeight and update it only when the document height changes.
     Reading scrollHeight on every scroll event forces reflow. */
  let max = document.documentElement.scrollHeight - window.innerHeight;
  new ResizeObserver(() => {
    max = document.documentElement.scrollHeight - window.innerHeight;
  }).observe(document.documentElement);
  window.addEventListener('scroll', () => {
    bar.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
  }, { passive: true });
}


/* =====================================================
   PANEL SCROLL FADE-IN
   ===================================================== */

/* Always watched, even with reduced motion: the CSS shows every panel then
   (html[data-motion="reduce"] .panel), and panels keep getting .in-view as
   they're scrolled to, so switching back to full motion never hides a
   panel already on screen; only ones not reached yet fade in. */
function initScrollFade() {
  const panels = document.querySelectorAll('.panel');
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

  const setOpen = open => {
    toggle.setAttribute('aria-expanded', String(open));
    menu.classList.toggle('open', open);
  };

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setOpen(false)));

  /* Close on Escape or a tap outside the header */
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.classList.contains('open')) { setOpen(false); toggle.focus(); }
  });
  document.addEventListener('click', e => {
    if (menu.classList.contains('open') && !e.target.closest('.site-header')) setOpen(false);
  });
}


/* =====================================================
   INIT
   ===================================================== */

document.addEventListener('DOMContentLoaded', async () => {
  initMotionToggle();
  initHeadingFlicker();
  initTopOffset();
  initLondonClock();
  initMobileNav();
  initShowreel();
  initPlayer();
  initCardPreviews();
  initSectionTracking();
  initSectionViews();
  initNavCurrent();

  const year = document.getElementById('footer-year');
  if (year) year.textContent = new Date().getFullYear();

  const loadCsv = path => fetch(path, { cache: 'no-store' })
    .then(r => r.ok ? r.text() : Promise.reject(r.status)).then(projectsFromCsv);

  const [shortsRes, longRes, clientsRes, saleRes, siteRes, testimonialsRes, youtubeRes, socialRes] = await Promise.allSettled([
    loadCsv('data/projects/shorts.csv'),
    loadCsv('data/projects/long.csv'),
    fetch('data/clients.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('data/sale.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('data/site.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('data/testimonials.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('data/youtube.json', { cache: 'no-store' }).then(r => r.json()),
    fetch('data/social.json', { cache: 'no-store' }).then(r => r.json()),
  ]);

  if (youtubeRes.status === 'fulfilled' && youtubeRes.value) ytData = youtubeRes.value;
  if (socialRes.status === 'fulfilled' && socialRes.value?.tiktok) socialData = socialRes.value;

  const projects     = {
    short: shortsRes.status === 'fulfilled' ? shortsRes.value : [],
    long:  longRes.status   === 'fulfilled' ? longRes.value   : [],
  };
  const clientConfig = clientsRes.status  === 'fulfilled' ? clientsRes.value  : [];
  const sale         = saleRes.status     === 'fulfilled' ? saleRes.value     : null;
  const site         = siteRes.status     === 'fulfilled' ? siteRes.value     : {};
  const testimonials = testimonialsRes.status === 'fulfilled' ? testimonialsRes.value : [];

  initSaleBanner(sale);
  renderRates(site.rates ?? []);
  renderContacts(site.contact ?? []);
  initNotice(site.notice);
  renderBrief(site.brief ?? []);
  renderTos(site.tos ?? [], site.tosSummary, site.tosUpdated);
  renderPrivacy(site.privacy);
  initPrivacyDialog();
  renderFaq(site.faq ?? []);
  const testimonialsReady = renderTestimonials(Array.isArray(testimonials) ? testimonials : []);

  /* Titles / thumbnails from YouTube first, then build the carousels
     (the carousels clone cards, so they need final data up front) */
  enrichProjects(projects).then(p => {
    renderStats(p, clientConfig);
    renderWorkGroup(p.short, 'short');
    renderWorkGroup(p.long,  'long');
    testimonialsReady.then(linkTestimonialsToWork);
  });
  initClients(clientConfig);
  initPlayhead();
  initScrollFade(); /* after rendering, so generated panels fade in too */
});
