/* =====================================================
   Build step: fetch YouTube data → data/youtube.json
   ===================================================== *

   Runs in the deploy workflow (Node 20+, no packages). Looks up every
   channel in data/clients.json and data/testimonials.json, and every
   video in data/projects/shorts.csv and data/projects/long.csv, using the YouTube Data API. Writes the
   results to data/youtube.json, which the site reads. Visitors' browsers
   never call the API, and the key is never published.

   If the API fails, this never writes blank data:
     1. Anything that failed is filled from the last good data, which is
        the data/youtube.json currently live on the site.
     2. If something is still missing (a new channel or video, or no live
        copy to fall back on), the script exits with an error. That stops
        the build, so the live site keeps its current version.

   Env:
     YT_API_KEY      required. GitHub: repository secret of the same name.
     LAST_GOOD_URL   default https://nxrnt.com/data/youtube.json
     YT_REFERER      default https://nxrnt.com/ (for keys restricted by
                     HTTP referrer)

   Locally (optional, to see real data while developing):
     YT_API_KEY=your-key node scripts/fetch-youtube.mjs
   Without data/youtube.json the site still runs, with placeholder names
   and avatars. That file is gitignored. */

import { readFile, writeFile } from 'node:fs/promises';

const ROOT          = new URL('../', import.meta.url);
const API_KEY       = process.env.YT_API_KEY || '';
const LAST_GOOD_URL = process.env.LAST_GOOD_URL || 'https://nxrnt.com/data/youtube.json';
const REFERER       = process.env.YT_REFERER || 'https://nxrnt.com/';
const OUT_FILE      = new URL('data/youtube.json', ROOT);

const warn = msg => console.log(`::warning::${msg}`);
const fail = msg => { console.log(`::error::${msg}`); process.exit(1); };

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(new URL(path, ROOT), 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return fallback;
    fail(`${path} isn't valid JSON: ${err.message}`);
  }
}

/* ---- URL parsing: keep in step with js/main.js ---- */

function parseChannelUrl(url) {
  try {
    const path   = new URL(url).pathname;
    const handle = path.match(/^\/@([\w-]+)/);
    const chId   = path.match(/^\/channel\/(UC[\w-]+)/);
    const legacy = path.match(/^\/(?:c|user)\/([\w-]+)/);
    if (handle) return { param: 'forHandle',   value: '@' + handle[1] };
    if (chId)   return { param: 'id',          value: chId[1] };
    if (legacy) return { param: 'forUsername', value: legacy[1] };
  } catch {}
  return null;
}

function isYouTubeChannel(url) {
  try { return /(^|\.)youtube\.com$/.test(new URL(url).hostname) && !!parseChannelUrl(url); }
  catch { return false; }
}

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

function formatSubs(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M subs';
  if (n >= 1_000)     return Math.round(n / 1_000) + 'K subs';
  return n + ' subs';
}

/* 950 → "950 views", 1234 → "1.2K views", 12345 → "12K views" */
function formatViews(n) {
  const short = (value, unit) =>
    (value < 10 ? (Math.floor(value * 10) / 10).toString() : Math.floor(value).toString()) + unit;
  if (n >= 1e9) return short(n / 1e9, 'B') + ' views';
  if (n >= 1e6) return short(n / 1e6, 'M') + ' views';
  if (n >= 1e3) return short(n / 1e3, 'K') + ' views';
  return `${n} ${n === 1 ? 'view' : 'views'}`;
}

/* ---- What the site needs ---- */

const clients      = await readJson('data/clients.json', []);
const testimonials = await readJson('data/testimonials.json', []);
const projectsCsv  = (await Promise.all(['data/projects/shorts.csv', 'data/projects/long.csv'].map(path =>
  readFile(new URL(path, ROOT), 'utf8').catch(() => '')))).join('\n');

const channelUrls = [...new Set([
  ...clients.map(c => typeof c === 'string' ? c : Array.isArray(c) ? c[0] : null),
  ...testimonials
    .filter(t => t && !t.template && t.quote)
    .map(t => t.channel || (t.link && isYouTubeChannel(t.link) ? t.link : null)),
].filter(url => typeof url === 'string' && parseChannelUrl(url)))];

/* Every YouTube video in the two CSVs (only the links matter here) */
const videoIds = [...new Set(
  (projectsCsv.match(/https?:\/\/[^\s,"]+/g) ?? [])
    .map(link => parseYouTubeVideoId(link))
    .filter(Boolean))];

/* ---- Fetch ---- */

async function api(path) {
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}&key=${API_KEY}`, {
    headers: { Referer: REFERER },
  });
  if (!res.ok) {
    /* Google's message (quota, bad key…) without echoing the key */
    let reason = '';
    try { reason = (await res.json()).error?.message ?? ''; } catch {}
    throw new Error(`HTTP ${res.status}${reason ? ` - ${reason}` : ''}`);
  }
  return res.json();
}

async function fetchChannel(url) {
  const { param, value } = parseChannelUrl(url);
  const data = await api(`channels?part=snippet,statistics&${param}=${encodeURIComponent(value)}`);
  const ch   = data.items?.[0];
  if (!ch) throw new Error('channel not found');
  const thumbs = ch.snippet?.thumbnails ?? {};
  const out = {
    name:   ch.snippet?.title || null,
    handle: ch.snippet?.customUrl || url,
    subs:   ch.statistics?.hiddenSubscriberCount ? null : formatSubs(+ch.statistics?.subscriberCount),
    pfp:    (thumbs.medium || thumbs.default)?.url ?? null,
  };
  if (!out.name || !out.pfp) throw new Error('response had no name or picture');
  return out;
}

/* Up to 50 videos per request. Returns { id: data }; ids missing from it failed. */
async function fetchVideos(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    try {
      const data = await api(`videos?part=snippet,statistics&id=${batch.map(encodeURIComponent).join(',')}`);
      for (const v of data.items ?? []) {
        if (!v.snippet?.title) continue;
        const n = Number(v.statistics?.viewCount);
        out[v.id] = {
          title:   v.snippet.title,
          channel: v.snippet.channelTitle || null,
          views:   Number.isFinite(n) ? formatViews(n) : null,
          /* raw number, so the site can add TikTok/Instagram views to it */
          viewCount: Number.isFinite(n) ? n : null,
        };
      }
    } catch (err) {
      warn(`Video lookup failed (${batch.length} videos): ${err.message}`);
    }
  }
  return out;
}

const channels = {};
const videos   = {};
const failed   = { channels: [], videos: [] };

if (!API_KEY) {
  warn('YT_API_KEY is not set, so nothing could be fetched.');
  failed.channels.push(...channelUrls);
  failed.videos.push(...videoIds);
} else {
  await Promise.all(channelUrls.map(async url => {
    try { channels[url] = await fetchChannel(url); }
    catch (err) { warn(`Channel lookup failed: ${url} (${err.message})`); failed.channels.push(url); }
  }));
  Object.assign(videos, await fetchVideos(videoIds));
  for (const id of videoIds) {
    if (!videos[id]) { warn(`Video lookup failed: ${id}`); failed.videos.push(id); }
  }
}

/* ---- Fill failures from the last good data ---- */

if (failed.channels.length || failed.videos.length) {
  let lastGood = null;
  try {
    const res = await fetch(LAST_GOOD_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    lastGood = await res.json();
    console.log(`Using last good data from ${LAST_GOOD_URL} (generated ${lastGood.generated ?? 'unknown'})`);
  } catch (err) {
    warn(`Couldn't load last good data from ${LAST_GOOD_URL}: ${err.message}`);
  }

  failed.channels = failed.channels.filter(url => {
    const prev = lastGood?.channels?.[url];
    if (prev?.name && prev?.pfp) { channels[url] = prev; return false; }
    return true;
  });
  failed.videos = failed.videos.filter(id => {
    const prev = lastGood?.videos?.[id];
    if (prev?.title) { videos[id] = prev; return false; }
    return true;
  });

  if (failed.channels.length || failed.videos.length) {
    fail(
      'YouTube data is missing and there is no last good copy for:\n' +
      [...failed.channels, ...failed.videos.map(id => `video ${id}`)].map(s => `  ${s}`).join('\n') +
      '\nStopping the build so the live site keeps its current version.' +
      '\nIf a channel or video was deleted or renamed, fix its link in data/.');
  }
}

/* ---- Write ---- */

/* Same order as the data files, so diffs and logs are easy to read */
const ordered = (keys, map) => Object.fromEntries(keys.map(k => [k, map[k]]));
await writeFile(OUT_FILE, JSON.stringify({
  generated: new Date().toISOString(),
  channels:  ordered(channelUrls, channels),
  videos:    ordered(videoIds, videos),
}, null, 2) + '\n');

console.log(`Wrote data/youtube.json: ${channelUrls.length} channels, ${videoIds.length} videos.`);
