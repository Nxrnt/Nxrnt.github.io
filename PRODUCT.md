# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Any creator, any size, who makes funny content, from gaming and streaming to IRL. They are usually looking for an editor to take raw footage (Twitch VODs, recordings) and turn it into Shorts/TikToks/Reels or 10–20 minute YouTube videos. They land on the site to decide whether Nixie's style fits their channel and whether it's worth trying them out.

## Product Purpose

The portfolio and booking page for Nixie (EditorNixie), a UK-based freelance video editor (nxrnt.com). It shows the work, the clients, the rates and the terms, and gets a creator to reach out.

**Success = a DM or email asking to book a trial** (the half-price first two Shorts, or a test segment for long form). Contact channels: email (hello@nxrnt.com), X DMs (@EditorNixie), Discord (Nxrnt).

## Positioning

- **Comedy timing:** the edit finds and lands the funny moments: cut the boring bits, keep what people pause, replay and send to their mates.
- **Cheap, low-risk start:** low entry prices, first 2 Shorts half price, a short test segment before a long-form commitment.

Lead with the style (fast, funny, meme-heavy), not the niche. Never say "VTuber" in site copy, titles or meta, and don't frame Nixie as only a gaming editor. Client video titles in the CSVs are the clients' own and stay as they are.

## Operating Context

Creators often arrive from X, Discord or YouTube links, frequently on a phone. They compare the work against their own channel, check prices and turnaround, then message. Footage arrives as Twitch editor access, VOD links, or Drive/Dropbox/WeTransfer links. Payment is PayPal in USD; Nixie works UK time with clients worldwide.

## Capabilities and Constraints

- Services: long form (VOD/recording → 10–20 min YouTube video, from $100, ~1 week, 50% upfront) and short form (9:16 Shorts/TikTok/Reels with cuts, captions, memes and simple effects, from $20, ~2 days). Delivered as 1080p MP4.
- Not offered: thumbnails.
- Static single-page site, plain HTML/CSS/JS, no build framework, GitHub Pages. Content lives in data files (`data/site.json`, `data/projects/*.csv`, `data/clients.json`, `data/testimonials.json`, `data/sale.json`); edit data, not markup.
- YouTube stats are fetched at build time; no API keys in the browser.
- Analytics: Umami Cloud only, cookieless. No cookies, no consent banner, no other trackers.
- Time-limited sale banner driven by `data/sale.json`.

## Brand Commitments

- Name: Nixie / EditorNixie; domain nxrnt.com.
- Voice: casual, first person, British, a bit self-deprecating and funny ("I cut things."). Plain words, no agency-speak.
- Personality: into horror, punk and anything a bit weird; the site is allowed to be weird too.
- Existing assets: avatar (`images/avatar.webp`), showreel, wordmark, self-hosted fonts in `fonts/`.

## Evidence on Hand

- Work: `data/projects/shorts.csv` (~19 Shorts) and `data/projects/long.csv` (~7 long-form edits), with real YouTube/TikTok/Instagram view counts.
- Clients: YouTube channels in `data/clients.json`.
- Testimonials: two real ones in `data/testimonials.json` (DukTV 2021–22, LuciaVT 2025–26), with screenshots. Don't invent more.
- Tools: Premiere Pro, After Effects, Photoshop.
- No press, case studies or retainer stats; don't fabricate them.

## Product Principles

1. The work sells it: let creators see and hear the edits quickly.
2. Make trying Nixie feel easy and cheap; the trial offer should be easy to find and act on.
3. Contact is one tap away and says how fast replies come.
4. Honest numbers only: real views, real clients, real quotes.
5. Funny and a bit weird, never generic or corporate.

## Accessibility & Inclusion

Respects `prefers-reduced-motion` plus an on-page Reduce motion toggle (saved locally). Autoplaying previews are muted, with pause controls on the showreel and carousels. No formal standard has been committed to.
