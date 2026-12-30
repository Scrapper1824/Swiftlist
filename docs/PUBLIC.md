# Running a public Swiftlist

Swiftlist can be reached by anyone on the internet, invite only or with open sign-ups. Follow this
checklist before you share the address.

## 1. HTTPS through a reverse proxy

Never expose port 3000 directly. Put Caddy, nginx or a Cloudflare Tunnel in front (see
[UBUNTU.md, section 5](UBUNTU.md#5-https-and-a-real-domain-for-family-outside-your-home)) and set
these in `.env`:

```
PUBLIC_URL=https://wishes.example.com
HOST=127.0.0.1
TRUST_PROXY=1
```

- `HOST=127.0.0.1` keeps port 3000 reachable only by the proxy on the same server.
- `TRUST_PROXY=1` makes Swiftlist use the visitor's real address for its limits. **Only set it
  together with `HOST=127.0.0.1`**: without a proxy in front, anyone could fake their address and
  skip the limits. If you forget it behind a proxy, every visitor looks the same and the server log
  says so.
- Over HTTPS, sign-in cookies are marked secure and browsers are told to stick to HTTPS (HSTS).

## 2. Sign-ups and accounts

The admin page (crown icon) has the controls:

- **Sign-ups**: invite only by default. Create an invite and send its link to one person. A link makes
  one account, works for 7 days and can be cancelled. You can also open sign-ups to everyone.
  `SWIFTLIST_SIGNUPS=open` in `.env` sets the starting state; the admin page setting wins once you change it.
- Share links keep working without an account. People only need one to make lists or mark gifts.
- **People**: turn an account off (it is signed out everywhere and can't sign in) or delete it with
  all of its lists.

Built-in protection against sign-up abuse:

- At most 5 new accounts per address per hour, and `LIMIT_SIGNUPS_PER_HOUR` (default 30) for the
  whole site. `LIMIT_USERS` caps the total number of accounts (0 = no cap).
- A hidden form field that sign-up bots fill in and people never see.
- Sign-in is limited per address and per account (10 tries per 15 minutes), and password reset
  links are single-use and expire after an hour.

## 3. Per-account limits

Every account except the admin gets a fair share. Change them in `.env` (0 turns a limit off):

| Variable | Default | Limit |
|---|---|---|
| `LIMIT_LISTS_PER_USER` | `50` | Lists per account |
| `LIMIT_ITEMS_PER_LIST` | `500` | Items on one list |
| `LIMIT_LINK_CHECKS_PER_DAY` | `300` | Product links read per account per day (adding a link, Try again) |
| `LIMIT_IMPORTS_PER_DAY` | `20` | Amazon wish list imports per account per day |
| `LIMIT_SIGNUPS_PER_HOUR` | `30` | New accounts per hour, whole site |
| `LIMIT_USERS` | `0` | Accounts in total |

On top of these, every address gets at most 600 API calls a minute and 30 open live-update
connections.

### Daily price check

Swiftlist reads every item's price (and its regular price, when it's on sale) again each time the
server starts, and after that whenever a price is a day old, so lists stay current. It does not count
toward anyone's link checks. It reads one store at a time with a 4 second pause between them (about
900 items an hour), checking every 10 minutes for prices that are due. Prices an owner typed in by
hand are left alone until they press **Refetch details**.

| Variable | Default | What it does |
|---|---|---|
| `SWIFTLIST_DAILY_PRICE_CHECK` | on | `off` turns the price check off (also at start) |
| `PRICE_CHECK_EVERY_MINUTES` | `10` | How often it looks for prices that are due |
| `PRICE_CHECK_BATCH` | `25` | Items read per batch |
| `PRICE_CHECK_GAP_SECONDS` | `4` | Pause between items |

## 4. The link reader can't be turned against you

When someone adds a link, the server fetches it. Swiftlist makes sure that can't be abused:

- It never connects to your home network, the server itself or other private addresses, however
  the address is written (IPv6 tricks, DNS that changes its answer, redirects).
- It only uses web ports (80, 443, 8080, 8443), so it can't be used to probe other services.
- At most 4 links are read at once, and the hidden browser opens one page at a time with a short
  queue. A flood of links waits its turn instead of overloading the server.
- The hidden browser's traffic all goes through the same address checks. Its UDP traffic
  (WebRTC, QUIC) is turned off.

## 5. Privacy policy, terms and copyright

Swiftlist has public [`/privacy`](../web/src/pages/Legal.tsx), `/terms` and `/copyright` pages, linked at the bottom
of every page. They describe what the code really does.

- Fill in **Admin → Legal pages** with who runs the site, a contact email, and your state and country.
  The pages show these to everyone. A mailing address and phone are optional.
- New accounts must confirm they're 13 or older and agree. People who joined earlier see a notice
  asking them to. Swiftlist records the version and time.
- Everyone can download their data or delete their account in **Settings**.
- US copyright "safe harbor" also needs you to register a contact in the
  [Copyright Office's agent directory](https://www.copyright.gov/dmca-directory), with a name, address, phone and email.
- If you change what Swiftlist collects or shares (ads, analytics, affiliate links), update
  `web/src/pages/Legal.tsx`, and set a new `LEGAL_VERSION` in `server/legal.ts` so people are asked again.

The pages are a careful starting point, not legal advice.

## 6. Keep it updated and backed up

- Use **Admin → Update Swiftlist** regularly. Updates come from the protected `main` branch on
  GitHub.
- Turn on two-factor sign-in for the GitHub account that owns the repository.
- Back up the `data` folder (see [UBUNTU.md, section 7](UBUNTU.md#7-backups)).
- Set up `SMTP_*` so password reset emails reach people. Without it, reset links only appear in
  the server log.
