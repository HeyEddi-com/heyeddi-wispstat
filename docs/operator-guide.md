# Wispstat operator guide

**Date:** 2026-11-03  
**Instance UI:** `/docs` on your Worker

Cookie-free analytics on your Cloudflare Worker. Pageviews and light auto-events are on by default; custom goals and client shares are opt-in.

## Add a site

1. Overview → **Add a site**.
2. Enter **one domain root** (`example.com` or `app.example.com`). That host and every subdomain under it may send beacons. Install only that site’s snippet on hosts you want measured.
3. Pick a timezone (day boundaries + visit explorer).
4. Paste the snippet from Settings (or the create response).

```html
<script defer src="https://YOUR_WORKER/ws.js" data-site="s_…"></script>
```

`data-site` is public; it is not a secret.

## Defaults the script logs

- **Pageviews** on load (unless `data-auto="false"`).
- **SPA navigations** when `data-spa="auto"` (default).
- **Outbound link clicks** → `outbound:<host>` (disable with `data-auto-events="false"`).
- **File downloads** (pdf, zip, office, …) → `file_download:<name>` (`data-file-types` to customize).
- **Form submits** → `form_submit` (path only, **never** field values).
- **Click heat** → `hm.<x>.<y>.<d>` on a 12×12 grid of the whole page, where `<d>` is `m`, `t` or `d` for mobile (under 768 px wide), tablet (under 1024 px) or desktop. Throttled. The tracker sends the class only, never the width or raw coordinates. Disable with `data-heatmap="false"`.
- **Scroll depth** → `scroll.25` / `50` / `75` / `100`, once per pageview. A page that fits in the window sends none.

### Attribution (first touch, same local day)

On the first pageview of a load the tracker sends, when present:

- `utm_source` **or** `ref` **or** `via`
- `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
- external `document.referrer` (host → channel)

Those fields become the visitor-day’s first-touch source. Later pageviews/events/goals that day inherit it. For your CRM: `wispstat('attribution')`.

Optional: `data-respect-dnt`, `data-exclude="/admin"`, `data-mask="/user/*"`, `data-hash-mode`.

## Custom events

```js
wispstat('pageview');
wispstat('event', 'signup');
wispstat('event', 'purchase', { value: 49.9 });
wispstat('event', 'signup', { props: { role: 'founder' } });
```

Names ≤64 chars, `[a-z0-9_:.-]`. Create a **Goal** for conversions. Props need Settings → Event properties.

## Visits (journeys)

Site → **Visits**. Same-day explorer over raw partitions (~3 days):

- Filter: min duration, has/missing `form_submit` / `outbound` / `file_download`, or a single visitor hash
- Open a visit → ordered timeline (pages + events). No replay.
- Typical paths for the filtered set

Sessions are approximate: same visitor hash, new session after 30 minutes idle, same local day. New sites enable session rollups by default.

## Heatmaps

Site → **Heatmaps**. Aggregate attention map for a date range (up to 31 days), one path and one device type:

- 12×12 click intensity over the whole page, top to bottom (not a pixel overlay of your CSS)
- Scroll depth as a share of pageviews that reached 25, 50, 75 and 100 percent
- Raw day while partitions exist; after day-close, rolled-up `heat_daily` (top 100 paths per day) and `scroll_daily`
- Clicks recorded before the device split were measured against the screen, so they cannot be drawn. The page shows how many there are.
- There is no page screenshot. Earlier versions loaded one from a third-party service, which sent your page URLs outside Wispstat.

No session replay.

## Share with a client

Site → Settings → **Share with a client** → Create share link. Links stay listed there with copy buttons until you revoke them.

- Open URL, or
- iframe embed. **Does not load yet:** the dashboard's headers block all framing (backlog WS-10).

Read-only. Revoke under API keys anytime.

**Know what you share.** A share link carries a read key. Today that key can open every report for the site, including Visits, visit timelines and Heatmaps, not only the summary. A summary-only share scope is backlog WS-10.

## Weekly digest

Check Site → Settings → **Weekly Slack digest**. On Mondays at 15:00 UTC each site with the digest on posts to Slack.

Each site can have its own **Digest webhook** (an https URL, stored on the site and never shown again after saving). A site without one uses the `SLACK_WEBHOOK_URL` secret. A site with neither is skipped.

The post covers the 7 closed days before today in the site's timezone, against the 7 days before them:
- visitors and pageviews with the change
- conversions and revenue when the site has goals
- the biggest referrer change
- the most recent unusual day and the referrers behind it

Email is not built. It needs a mail provider and a secret, so it stays a later option.

## Unusual days and early-exit pages

Summary lists **Unusual days**: days more than 30% away from the average of the same weekday over the 4 weeks before, with the referrers that explain the gap. It needs 3 of those 4 weeks and a baseline of at least 20 visitors, so quiet sites show nothing.

Summary also lists **Pages readers leave early**: pages with at least 50 views in the range where fewer than 20% of views reach 50% scroll. Short pages that fit the window send no scroll event and are never flagged. Each row links to its heatmap. Both lists read closed days only, so today is left out.

## Dashboard notes

- The dashboard loads its fonts from your Worker. Opening it sends no request to a font host, so operator addresses are not shared with one.
- Charts can be read by keyboard: focus the chart, then use the left and right arrow keys, Home and End.
- A sign-in that has expired sends you to the login page.
- The retention report is not in the dashboard. The `/retention` API route stays for people who use it.

## Funnels

A funnel counts visitors who hit its events in order. The count for each day is saved when the day closes, so a funnel covers any range back to the day it was created. Days before that have no counts, and the Funnels page says where the counts start. Visitors are identified by a hash that changes daily, so a person who returns the next day counts again.

## Teams

Site → Settings → **Members**. Enter an email and a role.
- If the person already has an account, they get access to the site at once.
- If not, an account is created without a password and you get an invite link to copy. It works once and expires after 7 days. Wispstat does not send email. Saving the person again makes a new link.
- A **viewer** can read the site. An **owner** of the site can also change its settings, goals, keys and members. A site owner has no rights on other sites and cannot delete the site: only an account owner can.
- Emails match without regard to capitalisation, for sign-in and for invites.

## Delete a site

Site → Settings → **Delete this site**. Type the domain to confirm. This removes the site, its keys, goals, rollups and raw events from the Worker's databases. Backups in R2 keep their copy until they age out. Only a signed-in owner can do it: API keys cannot.

## MCP (agents)

Point Cursor (or any MCP client) at `mcp/src/index.js` with:

- `WISPSTAT_BASE_URL`: your Worker origin  
- `WISPSTAT_API_KEY`: a **read** key from Settings  

Tools: budget, summary, sources, live, visits, heatmap, visit timeline. Details in `mcp/README.md`.

Verify after deploy:

```bash
WISPSTAT_BASE_URL=https://YOUR_WORKER WISPSTAT_API_KEY=wsk_… npm run smoke:mcp
```

## Service key (another server)

Set `SERVICE_KEY` when another server must create sites or read the overview without a login.

```bash
openssl rand -hex 32          # make the value
wrangler secret put SERVICE_KEY   # paste it
```

The server sends `x-ws-service: <value>` and, on writes, `x-ws-csrf: 1`. The key has full owner access to every site. Rotate it by setting a new value with `wrangler secret put SERVICE_KEY` and updating the calling server; the old value stops working at once. Remove it with `wrangler secret delete SERVICE_KEY`. With the secret unset, the header is refused. Details: README, "Service key".

## Security

Visitors: no cookies by default; daily hashes; domain root + subdomains.  
You: strong owner password; keep SETUP_TOKEN private.  
Clients: a share link shows visitors, pageviews and revenue only. Links made before this release have full read access: revoke and recreate them.  
Forms: submit events never include field values.

Report product vulnerabilities privately: [security@heyeddi.com](mailto:security@heyeddi.com).
See [`SECURITY.md`](../SECURITY.md) for secure reporting steps and an operator checklist.

## Data budget

Overview estimates Cloudflare Free writes/requests vs ~100k/day caps from real traffic only.
