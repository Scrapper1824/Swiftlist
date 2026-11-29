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

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 15 (App Router) + TypeScript** | Server components for fast pages, server actions and route handlers for the link fetcher, one codebase. |
| Styling | **Tailwind CSS + shadcn/ui (Radix)** | Accessible primitives with full control over the look. |
| Motion | **Framer Motion** | Smooth list insert/remove, shared-layout card transitions, page fades. |
| Auth, DB, realtime, storage | **Supabase** | Postgres with row-level security, email + Google/Apple sign-in, Realtime channels for live family updates, Storage for cached product images. |
| Link metadata | Server route using **open-graph-scraper / metascraper** plus JSON-LD `Product` parsing, with a headless fallback (Playwright on a worker) for stubborn stores | Covers most shops cheaply, with a fallback for script-rendered pages. |
| Validation | **Zod** | Shared schemas for forms and API. |
| Data fetching | **TanStack Query** | Optimistic updates that merge cleanly with realtime events. |
| Hosting | **Vercel** (app) + Supabase (managed) | Free tiers cover personal and family use. |
| Testing | **Vitest** (units, scraper fixtures) + **Playwright** (end-to-end) | |

## 3. Data model (Postgres)

```
profiles      id (=auth.users.id) · display_name · avatar_url · created_at
lists         id · owner_id → profiles · title · description · emoji/cover
              · visibility ('private'|'shared') · created_at · updated_at
items         id · list_id → lists · url · title · price_cents · currency
              · image_url (cached in Storage) · store_name · note
              · priority (1–3) · quantity · position (for drag ordering)
              · fetch_status ('pending'|'ok'|'failed') · created_at · updated_at
list_shares   id · list_id → lists · token (random, unguessable) · role ('viewer'|'claimer')
              · created_by · revoked_at · created_at
list_members  list_id · user_id · role ('viewer'|'claimer'|'editor') · joined_at
claims        id · item_id → items · claimed_by → profiles · quantity · created_at
price_history item_id · price_cents · checked_at        (for price-drop hints, later)
```

**Row-level security**
- Owners have full access to their lists and items.
- Members (joined through a share link) can read the list and its items; claimers can
  insert and delete their own claims.
- **Claims are hidden from the list owner** by policy, so surprises stay surprises.
- Anonymous viewers with a valid share token can read through a server route that checks
  the token; nothing is public by default.

## 4. Features

### Auth
- Sign-in screen with email magic link and password, plus Google (and Apple later).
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
4. Optional store adapters for big retailers whose pages need special handling.
5. Fallback: queue a headless-browser fetch for script-rendered pages.
6. Download the chosen image into Supabase Storage (stable, fast, no hotlink breakage).
7. Cache results by normalized URL for 24 hours.

### Sharing and live updates
- "Share" opens a sheet: copy link, choose viewer or can-claim, revoke a link anytime.
- Family can open the link without an account (view only) or sign in to claim gifts.
- **Supabase Realtime** subscription on `items` (and `claims` for non-owners), filtered by
  `list_id`. New items slide in with an animation and a subtle "New" badge; edits and
  removals update in place. TanStack Query cache is patched from events so there's no flicker.
- Presence indicator ("Mom is viewing") as a nice touch.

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
app/
  (auth)/login, signup, reset
  (app)/lists, lists/[id]
  s/[token]            # shared list view
  api/metadata         # link fetcher
components/            # ui (shadcn), item-card, add-item-input, share-sheet
lib/                   # supabase clients, scraper, zod schemas, realtime hooks
supabase/migrations/   # SQL schema + RLS policies
tests/                 # vitest + playwright
```

## 7. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | **Scaffold** | Next.js + Tailwind + shadcn + Supabase wired; lint, typecheck, CI on GitHub Actions; deployed preview on Vercel. |
| M1 | **Auth** | Sign-in/up/reset screens, protected routes, profile row created on sign-up. |
| M2 | **Lists and items (manual)** | CRUD for lists and items with notes, priority, quantity, reorder; RLS policies with tests. |
| M3 | **Link auto-fill** | Paste a URL → title, price, image, store filled; images cached; fixture tests for 10+ real store pages. |
| M4 | **Sharing and live updates** | Share links with roles, shared view, realtime inserts/edits/deletes, claiming hidden from owner. |
| M5 | **Polish** | Motion pass, empty/loading/error states, dark mode, mobile pass, accessibility audit, Lighthouse 90+. |
| M6 | **Extras** | Price-drop tracking, presence, occasions, PWA. |

## 8. Risks

- **Stores that block scraping** (Amazon especially). Mitigation: JSON-LD/OG first,
  headless fallback, per-store adapters, and always allow manual edit.
- **Price accuracy** varies by region and logged-in state; show "as of" timestamps.
- **SSRF and abuse** on the fetch endpoint; validate URLs, block private ranges,
  rate-limit per user.

## 9. What you'll need to set up

- A free **Supabase** project (URL + anon key + service key as environment variables).
- A free **Vercel** account connected to this repo for hosting.
