# Nixie — Video Editing Portfolio Site

Brief for Claude Code. Read this fully before every session. Build a portfolio website for **Nixie**, a freelance video editor. Fill every gap marked `[TBC]` with a clearly visible placeholder. Never invent anything.

---

## 1. Hard rules

- **Start fresh.** Do not reuse anything from Nixie's previous Carrd site or old NixieDev studio site (full list in section 8).
- **Nav:** exactly `Work`, `About`, `Contact`, `TOS`, in that order.
- **Fonts:** Google Fonts only (see 6.4).
- **Showreel:** use a placeholder. The reel is still being made (see 7.2).
- **No fake content:** no invented clients, testimonials, view counts, stats or logos. Use placeholders.
- **Client work:** only show work Nixie has permission to use. Mark every project card `[TBC: permission]` until he confirms it.
- **Spelling:** British English.
- **Accessibility:** text meets WCAG AA contrast, visible focus states, works by keyboard, uses semantic HTML, alt text on images, and respects `prefers-reduced-motion`.
- **No trackers or cookies**, so the site doesn't need a cookie banner.

## 2. Tech

- Static site: plain HTML, CSS and vanilla JS. No framework or build step unless it's really needed.
- One page, with anchor sections for Work, About and Contact and smooth scrolling.
- Mobile first and fully responsive.
- Keep project data in one editable JS/JSON array, so Nixie can add work without touching layout code.
- Lazy-load all video embeds.

---

## 3. About Nixie (content source)

|              |                                                                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Name         | EditorNixie (professional name)                                                                                                              |
| Role         | Freelance video editor, UK-based, works with creators worldwide, prices in USD                                                               |
| Niche        | Gaming, VTuber and meme content                                                                                                              |
| Formats      | Mostly short form (YouTube Shorts, TikTok, Reels). Also does long form: Twitch VOD or recording → ~10-min YouTube video, and reaction videos |
| Growing into | IRL content. He's new to it, so write "open to IRL projects" and don't claim experience                                                      |
| Tools        | Premiere Pro, After Effects, Photoshop                                                                                                       |
| History      | Started in 2019 editing for streamer DukTV. Paused for university. Editing part-time consistently since 2024                                 |
| Background   | Game Design and Development graduate, so he knows games and gaming culture from the inside                                                   |
| Contact      | X: @EditorNixie · Discord: @Nxrnt · Email: `peter@nxrnt.com`                                                                                 |
| Also         | YouTube channel @NixieDev (game dev and editing). Footer link: `https://www.youtube.com/@NixieDev`                                           |
**Experience wording:** write "editing since 2019" or "consistently since 2024". Never write "7 years' experience", because there's a large gap for university.

## 4. Editing style

- Fast cuts and tight pacing. No dead air.
- Captions.
- Meme inserts and simple effects.
- Comedy-first, built for gaming and VTuber humour.
- Short form is built to stop the scroll. Long form turns hours of footage into the best ~10 minutes.

## 5. Workflow, pricing and turnaround

**Process (show as 4 short steps in About):**
1. The creator sends footage (VOD, recording or pre-picked clips) and a short brief. Timestamps and markers are welcome.
2. Nixie gives a fixed price per project. No hourly billing.
3. He edits and delivers.
4. Revisions, then a PayPal invoice in USD, per video.

**Revisions:** unlimited fixes if the edit doesn't match the brief. Changes beyond the original brief are quoted separately.

**Bulk:** 6 videos for the price of 5.

**Rates:** `[TBC: show or hide]`. If shown, use:
- Shorts: from $20 USD
- Long form: quoted per project

**Turnaround:** `[TBC]`
- Shorts: `[TBC] days`
- Long form: `[TBC] days`
- Reply to enquiries within: `[TBC] hours`

Leave these as visible placeholders. Don't guess numbers.

---

## 6. Design philosophy

### 6.1 Vibe
**A horror-punk edit suite at 3am.** It should feel dark, grainy and a bit unsettling, with loud punk accents, but still clean and easy to use. The personality goes in headings, textures, colour and motion. Body text stays plain and readable. Aim for funny, memorable and slightly chaotic, never a generic corporate freelancer template.

### 6.2 Layout: floating panels
- All content sits in separate **floating panels** over a dark, textured background. Leave clear gaps between panels so the background shows through.
- **Panel style:** dark grey fill, 1px border, deep soft shadow (large blur, low opacity), small radius (4–6px).
- **Hover:** the panel lifts slightly, its border shifts to an accent colour and it gets a faint outer glow.
- **Depth:** give panels slightly different depths, with subtle parallax on scroll. Turn parallax off for reduced motion.
- **Panels stay straight.** No rotation and no hard offset shadows.
- **Edit-suite motif:** every panel has a thin header bar, like a window in editing software. It holds a monospace label and a timecode, e.g. `01 / WORK  ·  TC 00:00:04:12`, plus a small red REC dot on the showreel panel.

### 6.3 Palette
One lead accent and several supporting accents. Don't use all the colours equally.

| Token        | Hex       | Role                                                           |
| ------------ | --------- | -------------------------------------------------------------- |
| `--black`    | `#0A0A0B` | Page background                                                |
| `--grey-900` | `#151417` | Panel fill                                                     |
| `--grey-800` | `#1F1D22` | Panel header bars, inputs                                      |
| `--grey-600` | `#3A363F` | Borders, dividers                                              |
| `--bone`     | `#EAE3D6` | Body text (off-white, slightly aged)                           |
| `--ash`      | `#A8A29A` | Secondary text                                                 |
| `--gold`     | `#F0A030` | **Lead accent:** buttons, links, focus ring, key highlights    |
| `--pink`     | `#F15BB5` | Secondary accent: hover glows, tags, glitch offset             |
| `--purple`   | `#9B5DE5` | Secondary accent: glitch offset, tags, large display text only |
| `--forest`   | `#2E5E4E` | Texture and large fills only, **never text**                   |
| `--olive`    | `#6B7A2F` | Texture, tags and large fills only, **never small text**       |

- Run a contrast check script on every text/background pair before finishing. Change shades if any pair fails AA.
- Long-form tags use purple and short-form tags use pink, or another consistent pairing.

### 6.4 Typography (Google Fonts)
- **Display:** `Grenze Gotisch` (blackletter, which gives horror, punk and metal-poster energy). Only use it for big headings and the wordmark, never below ~28px.
- **Body:** `IBM Plex Sans`, 16–18px, line-height 1.6.
- **Labels, timecodes, tags:** `IBM Plex Mono`, uppercase, letter-spaced.
- Maximum 3 families. Use `display=swap`.

### 6.5 Texture and motion
- Film grain overlay across the page: SVG `feTurbulence`, about 4–6% opacity, `pointer-events: none`.
- Faint scanlines on the showreel panel.
- **Headings:** a VHS-style chromatic split (pink and purple offset) on hover.
- **Punk accents:** CSS tape strips or photocopy-style blocks behind labels. Build them in CSS/SVG, with no stock images.
- Panels fade and slide in on scroll.
- One subtle flicker on the hero heading when the page loads. It must not loop.
- With reduced motion, turn off flicker, parallax and scroll animations.
- Never autoplay audio.

---

## 7. Page structure

### 7.1 Header
A floating panel bar that stays on screen when scrolling. The "Nixie" wordmark in Grenze Gotisch sits on the left and the nav (Work · About · Contact) on the right. On mobile, the nav becomes an accessible menu button.

### 7.2 Work: showreel (top of page)
- Large 16:9 panel styled like a program monitor.
- **Placeholder:** dark noisy panel, with `SHOWREEL — IN PRODUCTION` in mono and a REC dot. The dot blinks normally and stays static with reduced motion. **No fake play button.**
- Wrap it in a clearly commented block (`<!-- SHOWREEL: swap placeholder for YouTube embed or <video> here -->`), so replacing it later is a one-line change.
- Next to or below it: a short intro panel with the headline, one line of description and a `Contact` button.

**Headline options** (use the first, list the others in a code comment):
1. **Edits with teeth.**
2. **Cut loud. Cut fast.**
3. **Gaming & VTuber edits with bite.**

### 7.3 Work: project grid
- Floating panel cards loaded from the data array.
- Filter tabs: `All` / `Short form` / `Long form`.
- Shorts thumbnails are 9:16 and long-form thumbnails are 16:9. The grid has to handle both cleanly.
- **Each card shows:** thumbnail, title, creator `[TBC: permission]`, a format tag, and what was done (e.g. `2-hr VOD → 10-min YouTube video`).
- Start with 4–6 placeholder cards.

### 7.4 About
Panels for:
- Who he is and his niche
- Editing style (section 4)
- Tools
- History and game design background
- Process steps, revisions and bulk deal (section 5)
- Turnaround and rates, both `[TBC]`

Keep the copy casual, direct and a bit cheeky. Write short paragraphs.

### 7.5 Contact
- Links to email `[TBC]`, X and Discord, as large, easy-to-tap panels.
- Optional form, using `[TBC: form service or links only]`. If there's a form, add a one-line note saying the data is only used to reply.
- Reply-time line: `[TBC]`.

### 7.6 Footer
© 2026 Nixie · social links · @NixieDev YouTube link `[TBC]`.

---

## 8. Do NOT reuse (old sites)

**Old Carrd editing site:**
- Headings: "Raw footage, made watchable", "Cut to keep them watching", "Edits that keep viewers watching", "Your streams / video, made watchable", "Got footage? Let's talk.", "One flat price per video", "Recent edits"
- The "How it works" section and the "Request full portfolio" / "See all work" buttons
- Small-caps eyebrow labels above headings ("FREELANCE VIDEO EDITOR", "SELECTED WORK")
- The portrait showreel slot layout

**Old NixieDev studio site:**
- Vinyl sticker-sheet look, thick ink outlines, hard offset drop shadows, rotated cards
- Archivo Black and Chivo fonts, grey-blue backing-paper background, raccoon mark

## 9. Open decisions (ask Nixie, don't guess)
- Turnaround numbers and reply time
- Email address, and whether to use one handle everywhere
- Rates: shown or "quote on request"
- Which client clips to use, and permissions for each
- Domain and hosting
- Contact form or links only
- Whether to mention AI tools in his workflow