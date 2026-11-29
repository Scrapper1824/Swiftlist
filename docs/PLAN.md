# Swiftlist: Implementation Plan

Swiftlist is a wishlist web app where you sign in, build lists, paste a product link and get the
title, price and picture filled in automatically, add a note to every item, and share
a list with family who see new items appear live. The look is clean, modern and smooth,
with a pink palette and a friendly fox mascot.

## 1. Goals

- **Paste a link, get a card.** Title, price, currency, image and store name are pulled
  from the URL in a couple of seconds, and every field stays editable.
- **Notes on every item.** Size, colour, "any brand is fine", "this one, not the cheap one".
- **Share with family.** A share link (view-only or can-claim) that updates live as items
  are added, edited or removed.
- **Better than the usual wishlist sites:** gift claiming that the owner can't see
  (no spoiled surprises), priority and quantity, price-drop hints, and a UI that feels
  like a polished product rather than a template.

## 2. Tech stack (self-hosted Node.js)

Swiftlist runs as **one Node.js process** on your own machine or server. No outside
services are needed: no Supabase, no Vercel, no hosted database.

| Layer | Choice | Why |
|---|---|---|
| Server | **Node.js 20+ with Express 5** (TypeScript) | One process serves the API, live updates and the web app. |
| Database | **SQLite** via better-sqlite3 (one file in `data/`) | Zero setup, fast, easy to back up by copying a file. |
| Auth | Built in: email + password, **scrypt** hashing, httpOnly session cookies, CSRF header check, rate limiting | No third-party login service. |
| Live updates | **Server-Sent Events** from the Node server | Works through any reverse proxy, auto-reconnects, no extra service. |
| Link metadata | Built-in scraper: JSON-LD `Product` → Open Graph / `product:price` → microdata → store adapters (Amazon, Etsy) | Covers most shops; every field stays editable. |
| Images | Product pictures are downloaded into `data/images/` | No broken hotlinks, nothing loaded from the store when family views. |
| Web app | **React + Vite**, Tailwind CSS v4, Framer Motion, lucide icons, self-hosted fonts | Smooth, modern UI; built into static files the Node server serves. |
| Email (optional) | SMTP via nodemailer for password resets | Without SMTP, reset links are printed in the server log. |
| Testing | Vitest (scraper, price parsing, SSRF guard) + Playwright smoke run | |
| Deploy | `npm start`, Docker / docker-compose, or systemd; any reverse proxy for HTTPS | |

## 3. Data model (SQLite)

```
users          id · email (unique) · password_hash · display_name · created_at
sessions       id_hash (sha256 of cookie token) · user_id · expires_at · created_at
password_resets token_hash · user_id · expires_at · used_at
lists          id · owner_id → users · title · description · emoji · created_at · updated_at
items          id · list_id → lists · url · title · price_cents · currency · image_url
               · store_name · note · priority (1–3) · quantity · position
               · fetch_status ('pending'|'ok'|'failed') · created_at · updated_at
shares         id · list_id → lists · token (random) · role ('viewer'|'claimer') · created_at · revoked_at
list_members   share_id → shares · user_id → users · joined_at   ("Shared with you" on the dashboard)
claims         item_id → items · user_id → users · quantity · created_at
price_history  item_id · price_cents · checked_at   (powers the "price drop" badge)
```

**Access rules (enforced in the server routes)**
- Owners have full access to their lists and items.
- Anyone with an active share link can read the list and get live updates.
- Signed-in family on a "family link" can claim and unclaim items.
- **Claims never reach the owner**: not in API responses and not in the live stream.
- Turning off a share link stops access immediately and closes open viewers.

## 4. Features

### Auth
- Sign-in screen with email and password, sign-up, forgot/reset password, change password.
- Clean split layout: brand panel on one side, form on the other; smooth transitions
  between sign-in, sign-up and reset.

### Lists
- Dashboard of your lists as cards (cover emoji or image, item count, last updated).
- Create, rename, reorder, delete; empty states with a gentle call to action.

### Items
- **Add by link:** paste a URL into one input. A skeleton card appears instantly, then
  fills in as metadata arrives (optimistic insert, `fetch_status = pending`).
- Auto-filled title, price, currency, image and store; all editable; manual entry if a
  site blocks fetching.
- Per-item **note**, **priority** (must-have, nice-to-have), **quantity**.
- Drag to reorder, filter and sort by price, priority and date added.
- "Open in store" button with the original link.

### Link metadata fetcher
1. Validate the URL and block private IP ranges (SSRF guard).
2. Fetch HTML with a realistic user agent and a short timeout.
3. Parse in order: JSON-LD `Product`/`Offer` → Open Graph and `product:price:*` tags →
   microdata → page title and largest image.
4. Store adapters for big retailers whose pages need special handling (Amazon, Etsy).
5. Download the chosen image into `data/images/` (stable, fast, no hotlink breakage).
6. Cache results by normalized URL (tracking parameters stripped) for 24 hours.
7. Later: optional headless-browser fallback for script-rendered pages.

### Sharing and live updates
- "Share" opens a sheet with two links: a family link (can claim) and a view-only link. Copy or
  use the phone share sheet; turn a link off anytime.
- Family can open the link without an account (view only) or sign in to claim gifts.
- The Node server pushes item changes over **Server-Sent Events**. New items slide in with a
  "New" badge and a toast; edits, removals and reorders update in place.
- Presence: the owner sees "Mom is viewing" while family has the list open.

### Gift claiming (the "better" part)
- Family marks "I'm getting this"; others see it as taken; the owner never does.
- Optional "hide claimed items" toggle for viewers.

### Later
- Price-drop tracking (scheduled re-fetch, `price_history`, a small down-arrow badge).
- Browser extension or mobile share-sheet to add items from any store page.
- Occasions (birthday, holidays) with dates and reminders.
- Dark mode is in from day one; PWA install later.

## 5. Design direction: pink and fox

**Brand:** Swiftlist, with a fox mascot (a nod to the swift fox). Playful in the details,
professional in the layout, so it stays clean rather than cartoonish.

**Palette** (CSS variables, light and dark):

| Token | Light | Dark | Use |
|---|---|---|---|
| `--pink-500` primary | `#EC4899` | `#F472B6` | Buttons, links, focus rings |
| `--pink-100` tint | `#FCE7F3` | `#3B1029` | Selected states, badges, "New" pill |
| `--fox-orange` accent | `#F97316` | `#FB923C` | Sparing highlights: price drops, claimed ribbon, mascot |
| `--cream` background | `#FFF8F5` | `#140E12` | Page background |
| `--ink` text | `#1F1720` | `#F8EEF3` | Body text |
| `--muted` | `#8A7A85` | `#A8949F` | Secondary text, borders |

Pink leads; fox orange is used as a small accent only, so the two never fight.

**Fox mascot and motifs**
- A simple geometric fox head logo (triangular ears, pink-to-orange gradient) used in the
  header, favicon and app icon.
- The fox appears in empty states ("Your fox is waiting for wishes"), the loading state
  (ears perk up while a link is being fetched), the 404 page and the share sheet.
- Subtle fox-ear notch on list cover cards and a tiny paw icon on the "claimed" ribbon.
- Mascot drawn as SVG so it scales crisply and animates with Framer Motion.

**Type and layout**
- Type: Geist or Inter for UI; a rounded display face (e.g. Fredoka or Nunito) for the
  Swiftlist wordmark and list titles.
- Large product imagery on rounded cards (16 px radius) with soft pink-tinted shadows;
  generous spacing on an 8 px grid.
- Login screen: split layout with the fox illustration on a soft pink gradient panel,
  form on the other side.

**Motion**
- 150–250 ms ease-out, spring physics for list inserts and reorders, the fox's ears and
  tail as small delight moments; respects `prefers-reduced-motion`.
- Mobile first: family will mostly open share links on their phones.

## 6. Project structure

```
server/
  index.ts            # Express app: API, SSE, static web app
  db.ts               # SQLite connection + migrations
  auth.ts             # password hashing, sessions, CSRF, rate limits
  events.ts           # live update hub (Server-Sent Events)
  routes/             # auth, lists/items/shares, shared (public) routes
  scraper/            # safeFetch (SSRF-guarded), parse (JSON-LD/OG/adapters)
web/
  src/pages/          # Landing, Auth, Lists, ListPage, SharedPage, Settings
  src/components/     # Fox mascot, ItemCard, ItemEditor, ShareSheet, UI kit
tests/                # vitest + HTML fixtures
data/                 # created at runtime: swiftlist.db + images/
```

## 7. Milestones

| # | Milestone | Status |
|---|---|---|
| M0 | **Scaffold**: Node server, SQLite, Vite web app, CI | Done |
| M1 | **Auth**: sign-in/up, reset, change password, sessions | Done |
| M2 | **Lists and items**: CRUD, notes, priority, quantity, sort, drag reorder | Done |
| M3 | **Link auto-fill**: scraper, image caching, refetch, fixture tests | Done |
| M4 | **Sharing and live updates**: share links, SSE, presence, secret claiming | Done |
| M5 | **Polish**: pink and fox theme, motion, dark mode, mobile layouts | Done (ongoing) |
| M6 | **Extras**: scheduled price re-checks, browser extension / share target, occasions with reminders, PWA install, backups page | Next |

## 8. Risks

- **Stores that block scraping** (Amazon especially). Mitigation: JSON-LD/OG first,
  per-store adapters, a "refetch" button, and every field is editable by hand. A headless-browser
  fallback can be added later if needed.
- **Price accuracy** varies by region and logged-in state; show "as of" timestamps.
- **SSRF and abuse** on the fetch endpoint: only http(s), private and local addresses blocked at
  connect time (including after redirects), size and time limits, per-user rate limit.
- **Single process**: live updates use in-memory pub/sub, so run one instance (plenty for a family).

## 9. What you'll need

- A machine that stays on with **Node.js 20+** (or Docker): a home server, Raspberry Pi, NAS or small VPS.
- For family outside your home network: a domain or tunnel (Caddy, nginx, Tailscale Funnel or
  Cloudflare Tunnel) for HTTPS.
- Optional SMTP credentials for password-reset emails.
