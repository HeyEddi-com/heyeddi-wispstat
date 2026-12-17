# Engineering decisions

**Last updated:** 2026-11-02

Engineering ADRs: separate from the **Design Decision log** in `.heyeddi/design.md`.

## Template

```markdown
### YYYY-MM-DD: Title

**Context:** …
**Decision:** …
**Consequences:** …
```

### 2026-11-02: R2 optional on first production deploy

**Context:** Nightly CORE export needs an R2 bucket; Free accounts may not have R2 enabled, and missing buckets fail `wrangler deploy`.

**Decision:** Comment out `[[r2_buckets]]` by default; `scripts/setup.mjs` creates the bucket when possible and re-enables the binding. Cron nightly job already no-ops when `BACKUPS` is missing.

**Consequences:** First deploy is D1+KV+Worker only. Ops backups stay Time Travel until R2 is wired.

### 2026-11-02: Setup patches real resource IDs

**Context:** Placeholder UUIDs in `wrangler.toml` cannot deploy to a real account.

**Decision:** `npm run setup` creates D1/KV (and optional R2), rewrites `database_id` / KV `id` in `wrangler.toml`, uploads secrets, migrates, builds, deploys.

**Consequences:** Operators must run setup in a logged-in terminal; agent shells block live deploy (local-first).

### 2026-12-13: Beacon rate limits stay in isolate memory

**Type:** decision

**Context:** The KV counter wrote twice per beacon, against about 1,000 KV writes a day on the free plan (WS-05).

**Decision:** enforceLimits counts in memory only. Login and claim failures use KV, written only on a failure (src/auth/throttle.ts).

**Consequences:** Each isolate limits the traffic it sees, so the limit is per location, not global. A Workers Rate Limiting binding is the upgrade path.

### 2026-12-13: Auto events are kind 2

**Type:** decision

**Context:** Heat clicks, scroll marks, outbound, download and form events were stored as custom events and inflated Events, the event breakdown and prefix goals (WS-07).

**Decision:** The collector stores them with k=2 and skips goal matching. Rollups for heat and scroll read k IN (1,2) so rows written before this change still count. Funnels read k IN (1,2). The visits explorer keeps outbound, download and form events but hides hm.* and scroll.*.

**Consequences:** Events written in the 3 days before deploy still count as custom events until their partition is dropped. Heat sampling or opt-in is not built: the per-page cap of 30 clicks stays.

### 2026-12-13: Share keys are read keys with the share scope

**Type:** gotcha

**Context:** api_keys.kind has a CHECK of read or server, so a new kind needs a table rebuild (WS-10).

**What bites:** A share link is kind read with scopes ["share"]. assertScope allows GET summary, timeseries and sources only. Keys with scope read are not limited. The Worker removes X-Frame-Options and frame-ancestors none for /embed/ responses.

**Consequences:** Share links created before this change carry scope read and keep full access. Revoke and recreate them.

### 2026-12-13: Hourly cron closes today and skips unchanged days

**Type:** gotcha

**Context:** Reports read only closed days, so today showed 0 (WS-01), and every closed day was rebuilt hourly (WS-06).

**What bites:** runHourly calls closeDay for every retained day up to the site-local today unless day_close holds the partition's current MAX(id). closeDay stores that MAX(id) as the day_close value.

**Consequences:** Old day_close values of 1 cause one extra rebuild per day after deploy.

### 2026-12-13: No global login lockout

**Type:** decision

**Context:** The PR reviewer asked for protection against distributed brute force on login and claim (PR 5).

**Decision:** Keep two counters per failure: one per address, one per account (the claim form uses the account key 'claim'). No instance-wide lockout.

**Consequences:** One account can be locked for a minute by 5 bad tries. An instance-wide lockout would let anyone lock the owner out.

### 2026-12-13: Movers and landing pages get their own endpoints

**Type:** decision

**Context:** WS-16 asked for compare=1 on breakdown and sources. Movers need rows that exist in only one period, which a LIMIT-ed breakdown drops (WS-16, WS-17).

**Decision:** GET /movers ranks changes per dimension (pages by views, referrers, countries and channels by visitors) with 3 gains and 3 losses each. GET /landing reads sessions_daily path-entry and flags pages with at least 20 sessions, in the top half by sessions, and a bounce rate of 70% or more.

**Consequences:** breakdown and sources keep their current shape. Both endpoints read rollups only, so they cost no extra writes. Landing pages need sessions turned on for the site.

### 2026-12-13: Share links keep their token

**Type:** decision

**Context:** Share links were shown once because only a hash was stored. Owners wanted them visible in Settings.

**Decision:** api_keys.share_token stores the full token for share keys only (migration 0006_share_token). The owner-only key list returns it as share_key. Read and server keys still show no secret.

**Consequences:** A database leak exposes share links, which read visitors, pageviews and revenue only. Revoke a link to cut access. Links made before this change have no stored token and cannot be shown again.

### 2026-12-13: UTM arguments and event properties are rolled up at day close

**Type:** decision

**Context:** Raw partitions are dropped after about 3 days. utm_content and utm_term, and the property columns p1 to p3, existed only there, so older ranges lost them (WS-22).

**Decision:** Day close writes utm_args_daily (all five UTM arguments, visitors, pv) and fills props_daily from the prop_defs slot to key map. Reads use the live partition, then the rollup, then sources_daily with blank content and term for days closed earlier. Saved links report visitors and pv for every UTM value they set.

**Consequences:** Property visitors are summed per day, so a returning visitor counts once per day. Days closed before this release show no properties and no content or term.

### 2026-12-13: Heatmap cells are page-relative, split by device, with no third-party screenshot

**Type:** decision

**Context:** The tracker divided clientY by the window height, so a footer click after scrolling landed near the bottom of the screen, and desktop and mobile shared one grid. The preview loaded a screenshot from a third-party service (WS-11, WS-12, WS-14).

**Decision:** The tracker sends hm.<x>.<y>.<m|t|d> using pageX and pageY over the page size and a width class (under 768, under 1024, else desktop). heat_daily gets a device column. Rows from before it have device '' and are only counted, not drawn. Scroll is reported as a share of pageviews, and a page that fits in the window sends no scroll event. The page screenshot is removed because page-relative cells no longer line up with a top-of-page image.

**Consequences:** Heatmaps show a plain grid until WS-13 (self-hosted full-page screenshots) is built. WS-13 needs Browser Rendering limits and an R2 bucket decided first. Old scroll.100 events from short pages stay in history and can push the 100 percent bar high.

### 2026-12-14: Attention signals read closed days only

**Type:** decision

**Context:** WS-20 flags busy pages where few readers scroll halfway. Raw partitions hold about 3 days and scroll events are rolled up at day close.

**Decision:** GET /attention reads scroll_daily and stats_daily in two queries. A page is flagged at 50 or more views, 20 or more 25 percent scroll events (so it is long enough to scroll), and under 20 percent of views reaching 50 percent. Today and unclosed days are not counted.

**Consequences:** A new site shows nothing until its first day closes. Short pages are never flagged because they send no scroll events. The thresholds are constants in src/api/attention.ts.

### 2026-12-15: Anomalies compare the same weekday, and the digest keeps its webhook in the database

**Type:** decision

**Context:** WS-19 needs a baseline that survives weekly traffic shape. WS-18 needs a webhook per site instead of one global secret.

**Decision:** A day is unusual when it is 30 percent or more from the mean of the same weekday in the 4 weeks before it, with at least 3 of those weeks present and a mean of at least 20 visitors. Drivers are referrers that moved the same way. sites.digest_webhook (migration 0009) holds an https URL, is write-only through PATCH, and the API returns only digest_webhook_set. The secret SLACK_WEBHOOK_URL stays as the fallback.

**Consequences:** Quiet sites never show callouts. Holidays can look unusual. A failed webhook is counted and does not stop other sites. Email delivery is not built.

### 2026-12-15: Visit timeline compares the blob and adds no index

**Type:** decision

**Context:** WS-35d: visitTimeline ran hex(vh) = ? over the whole partition. An index on ev(sid, vh) would speed it up.

**Decision:** The query now binds the visitor hash as a blob after checking it is hex. No index is added because D1 bills every index entry as a row written, and ev takes a write per beacon on the free plan.

**Consequences:** The lookup still scans a partition of about 3 days, but without hex() per row. Revisit if a timeline lookup gets slow.

### 2026-12-15: Consent hashes use SESSION_SECRET only

**Type:** decision

**Context:** WS-35f: the pepper for consented visitor ids fell back to SETUP_TOKEN, a one-time value operators rotate or discard.

**Decision:** The pepper is SESSION_SECRET. Without it the collector skips the consent write and /forget answers 503.

**Consequences:** Production has SESSION_SECRET set, so stored hashes are unchanged. A new self-hoster must set it, which check:secrets already requires.

### 2026-12-15: Invites are links, not email

**Type:** decision

**Context:** WS-24: only the claim flow created users, so PUT /members could not add anyone new.

**Decision:** Adding an unknown email creates a viewer account with no password and returns a one-time link (hash stored in invites, 7 days). Opening the link sets the password and signs the person in. No email is sent. A member whose role on a site is owner gets owner rights on that site only (principal.siteOwner), and cannot delete it. Emails are matched with lower().

**Consequences:** Owners share the link themselves until a mail provider exists. Migration 0010 adds a unique index on lower(email), which would fail on an instance that already holds two accounts differing only in case.

### 2026-12-15: Funnels roll up per day and count visitor-days

**Type:** decision

**Context:** WS-23: funnels read raw events, which last about 3 days, and silently cut a longer range.

**Decision:** closeDay writes funnel_daily (visitors per funnel step per day) for every funnel that exists. The read path counts days that still have a raw partition live and takes older days from funnel_daily, one query for all funnels. The response says where coverage starts (covered_from, partial). Visitor hashes are salted daily, so counts are visitor-days.

**Consequences:** A new funnel has no history before the day it was made, except the raw days. Editing steps is not supported, so stored rows cannot go stale. Visits and Live stay raw-only by nature.

### 2026-12-15: Dashboard fonts ship with the bundle; accent text uses a lighter token

**Type:** decision

**Context:** WS-30 and WS-31: the page asked Google Fonts for fonts, which the CSP already blocked, and accent green text measured 2.8:1 on the dark surface.

**Decision:** Fonts come from @fontsource packages and are copied into the build, with asset inlining off so no font becomes a data: URL under the CSP. A new --app-link token (7.9:1) is used for text and focus rings, and --app-accent stays for fills. Charts take colours from tokens through CSS classes. The Retention view is dropped from the router.

**Consequences:** The bundle grows by about 140 KB of font files, fetched only when used. Any new text in the accent colour should use --app-link.

### 2026-12-15: wrangler.toml keeps resource IDs; setup patches them

**Type:** decision

**Context:** WS-32 wanted the real D1 and KV IDs out of the committed wrangler.toml.

**Decision:** The IDs stay in the file. scripts/setup.mjs rewrites them through a tested pure function (scripts/lib/wrangler-toml.mjs), and the production deploy depends on them. Moving them to a gitignored file would make every deploy from a clean checkout need an extra step and risks deploying to the wrong database.

**Consequences:** A fork that deploys without running setup would target the original IDs and fail on permissions, not leak data. A fresh-account run by a person is still needed to close WS-32.

### 2026-12-15: User agent order decides device and OS

**Type:** gotcha

**Context:** WS-36 tests found iPhones counted as macOS, Android phones as Linux, iPads and Android tablets as mobile.

**What bites:** Check tablets before phones and Android and iOS before Linux and macOS, because those agents contain the desktop names and the word Mobile.

**Consequences:** Device and OS reports change for new data only. Past rollups keep the old values.

### 2026-12-15: Segments read raw days only in phase 1

**Type:** decision

**Context:** WS-21 click-to-filter needs visitor-level links between a dimension and the numbers. Rollups hold none.

**Decision:** A filter reads the raw per-day partitions (about 3 days) through the visit table and events. The response carries filter.covered_from and filter.partial and the dashboard shows it. Cards that cannot be filtered are hidden while a filter is on.

**Consequences:** Filtered ranges beyond the raw window are partial. A later phase needs 2-D rollups, which cost extra D1 rows written per day.

### 2026-12-16: Worker served on hey.heyeddi.com

**Type:** decision

**Context:** WS-38 wanted a first-party host that ad blockers do not match.

**Decision:** Custom domain hey.heyeddi.com through a routes block with custom_domain = true. workers.dev stays on. setup.mjs strips the block for forks.

**Consequences:** Logins on each host are separate sessions. To move HeyEddi sites to the new host, change their snippet.

### 2026-12-16: A routes block turns workers.dev off

**Type:** gotcha

**Context:** Deploying the hey.heyeddi.com route made heyeddi-wispstat.heyeddi.workers.dev answer 404 for about 10 minutes.

**What bites:** wrangler.toml sets workers_dev = true and preview_urls = false next to the routes block. After adding any route, curl both hosts before calling a deploy done.

**Consequences:** None while both lines stay.

### 2026-12-16: Account keys reuse the x-ws-service header

**Type:** decision

**Context:** The owner wanted one key, made in the dashboard, that adds sites, reads numbers and makes iframe links. The SERVICE_KEY secret did this but needed wrangler.

**Decision:** Keys starting wsa_ are stored as a hash in account_keys and accepted in x-ws-service with owner role under user id account:<id>. Only a signed-in person can make or revoke them. Up to 20 active.

**Consequences:** A leaked key is owner access until revoked. No per-key scopes yet; add them if a narrower key is needed.

### 2026-12-16: Segment rollups keep the top 10 values of four dimensions

**Type:** decision

**Context:** Click-to-filter reads raw days only (about 3 days). Longer ranges need a rollup that links a filter value to the numbers.

**Decision:** segment_daily stores, per closed day, totals for the 10 biggest values of country, device, channel and path, and for each a top 10 breakdown by the other three plus path. A cap row records how many values existed that day, so a reader can say a small value may read low. Rows are inserted through json_each, 250 per statement. Other filter dimensions stay raw-only.

**Consequences:** At most about 1,300 rows written per site per day, about $0.04 per site per month on paid D1 and under 2% of the free daily write allowance per site. The primary key is the only index. Days before this deploy are covered only while their raw partition still exists.

