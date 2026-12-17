# Product backlog

**Last updated:** 2026-11-16
**Source:** full project review of 2026-11-16 (see `reviews.md`). File references point at the tree as of that date, uncommitted work included.

Order is by user pain first, then cost. Each item names what "done" means and the test that proves it. A bug fix ships with a test that fails before the fix.

**Size:** S = under half a day, M = 1 to 2 days, L = 3+ days.

## Sprint order

1. **Trust the numbers:** WS-01 to WS-04
2. **Survive the free plan:** WS-05 to WS-08
3. **Close the security gaps:** WS-09, WS-10
4. **Make the data actionable:** WS-15 to WS-17, WS-26
5. **Heatmap rebuild:** WS-11 to WS-14 (needs WS-07; runs best after WS-37/38)
6. **Everything else:** by priority below

## Status 2026-12-13

- WS-01, 02, 03, 05, 06, 07, 08, 09, 10: [PR #5](https://github.com/HeyEddi-com/heyeddi-wispstat/pull/5), branch `fix/p0-trust-numbers`. WS-07 leaves heatmap sampling out.
- WS-04: fixed on branch `feat/dashboard-gaps-beacon`, with the dashboard restyle and the visit span it depends on.
- WS-15, 16, 17, 26: branch `feat/actionable-data` (deltas on every KPI, site currency, Overview sparklines, top movers, landing pages, range kept across tabs).
- WS-22: branch `feat/utm-args` (UTM rollup with content and term, link traffic by every UTM value, event properties report).
- WS-11, 12, 14: branch `feat/heatmap-rebuild` (page-relative cells by device, date-range API with a per-day path cap, scroll as a share of pageviews). WS-13 is not built: it needs Browser Rendering limits confirmed and an R2 bucket.
- WS-20: branch `feat/attention-signals` (busy long pages where under 20% of views reach 50% scroll, on Summary, each linked to its heatmap; closed days only).
- WS-18, WS-19: branch `feat/anomaly-callouts` (unusual days with the referrers behind them; weekly digest with week-over-week figures, top referrer change, anomaly and a per-site webhook). Digest email is not built: it needs a mail provider.
- WS-25, 34, 35: branch `fix/small-fixes` (site delete with typed domain, MCP tools and `level` fix, input checks, https-only consent pepper). WS-35a was already fixed (`dropPartition` drops `idem_*`) and WS-35c shipped with the digest change.
- WS-24: branch `feat/teams` (invite by email with a one-time set-password link, case-insensitive emails, site-level owner, members list; migration 0010).
- WS-23: branch `feat/funnels-range` (funnel step counts rolled up per day, read with the live days; the page says where counts start). Visits and Live keep their raw-only window and already say so.
- WS-27 to WS-31: branch `feat/dashboard-quality` (grouped navigation, one tab row per breakdown family, loading, empty and error states, 401 goes to login, deletes confirm, tables scroll in their card, AA text colour, visible focus, keyboard chart, fonts served from the Worker). The Retention view is removed; its API stays.
- WS-33, 36 and the code part of WS-32: branch `chore/ci-setup` (CI runs lint, dashboard `vue-tsc`, a 2 KB tracker gzip budget and local migrations, with grep instead of rg; `npm run deploy` builds first; the R2 setup regex now matches; README setup rewritten; 15 new tests that also fixed iPhone, iPad, Android and a null body to /c/forget). Not done: a hand run on a fresh Cloudflare account, and moving IDs out of the committed toml (see the decision).
- WS-21 phase 1: branch `feat/segments`. `filter=dim:value` on summary, timeseries, breakdown and sources; click a row in Pages/Audience/Events to filter; reads raw days only (about 3 days), says where data starts. Not done: 2-D rollups so a filter covers weeks, filters on movers, landing, anomalies, attention, funnels, visits.
- WS-37 was already done (`heyeddi.com` is on Cloudflare). WS-38: branch `feat/custom-domain`, Worker served on `hey.heyeddi.com`; workers.dev stays.
- Account keys: branch `fix/settings-links` (owner-level keys made on a dashboard page, same header as the service key, hashed in `account_keys`, migration 0012; Settings and API keys links on each Overview card).
- WS-21 phase 2: branch `feat/segments-rollup` (country, device, channel and page filters reach back past the raw window through `segment_daily`; migration 0013; up to about 1,300 rows written per site per day). Other filters stay raw-only.
- The marketing site moved to its own repo, `wispstat-marketing`: branch `chore/marketing-split-docs`.

## P0: Data you can trust

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-01 | **Today shows real numbers.** Reports read only closed days, so today is always 0 and yesterday is 0 until 01:05 local. `fillDays` pads today with 0, so every chart ends with a drop. | M | The hourly cron closes today provisionally (closeDay is already idempotent), or the queries merge today's live partition. Summary, timeseries, breakdowns, sources and the digest show today. `useRange` ends on the site's local date. Test: an event inserted today appears in the summary. | `src/cron/rollup.ts:355`, `src/api/queries.ts:49,196,237`, `dashboard/src/lib/range.ts:11` |
| WS-02 | **Server events never attribute.** `/t` mints the token with a 32-hex visitor hash, and `openVisitToken` requires 64 hex. | S | The regex accepts 32 hex. An end-to-end test calls `/t` and then `/api/v1/server/events`, and gets `attributed: true`. The existing test stops using a fake 64-hex hash. | `src/lib/visit-token.ts:68`, `src/collector/token.ts:102`, `tests/v12-v14.test.ts:26` |
| WS-03 | **Western time zones count late visitors twice.** The salt TTL is computed from UTC 23:59, so it expires before local midnight at UTC-6 and further west. | S | The TTL uses the local day end (`localDayEndSec`) plus 6 h. Test: a site at UTC-8 keeps one salt from 00:00 to 23:59 local. | `src/lib/salt.ts:42`, `src/collector/token.ts:15` |
| WS-04 | **Daily visit count stops at 100.** `visitSpan` returns `body.data.length` with `limit: 100`. | S | Counts come from a COUNT query. The list stays capped at 100. Test: 150 visits on a day report 150. | `src/api/visits.ts:108-126` |

## P0: Fit the Cloudflare free plan

The README promises ~50k pageviews/day on Free. These four items stop that promise from holding.

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-05 | **The rate limiter writes to KV on every beacon.** That's 2 writes per hit against ~1,000/day on Free, and a hot key tops out at ~1 write/sec. | S | Use the Workers Rate Limiting binding, or the in-memory damper alone. A beacon makes no KV write. Test covers the new path. | `src/lib/ratelimit.ts:34-50` |
| WS-06 | **The hourly cron rebuilds every closed day every hour.** | S | `closeDay` is skipped when the day is closed and the partition's `MAX(id)` hasn't moved since (watermark stored in `day_close`). Test: a second hourly run writes 0 rows. | `src/cron/rollup.ts:354-360` |
| WS-07 | **Auto events are stored as custom events.** `hm.x.y`, `scroll.*`, `outbound:*`, `file_download:*` and `form_submit` inflate the Events KPI, fill the event breakdown, match prefix goals and cost writes. `replaceState` resets the heat and scroll counters. | M | Auto events get their own kind (k=2), excluded from event totals, the event breakdown and goals. Heatmap capture is opt-in or sampled. `onNavigate` runs on `replaceState` only when the path changes. Tests for each exclusion. | `tracker/ws.ts:18,162,207-216,253-272`, `src/cron/rollup.ts:163,184`, `src/collector/index.ts:147` |
| WS-08 | **About 8 D1 round-trips per beacon.** `ensurePartition` runs every time, including 3 `ALTER TABLE` statements that always fail. `getAllSites` runs uncached, and the global `waitUntil` doesn't exist in module Workers. | M | The cron owns partition creation, and "partition ready" is cached per isolate. The sites list is cached for 60 s, and `ctx.waitUntil` is passed through. | `src/collector/index.ts:125,162,255`, `src/lib/partitions.ts:130-188`, `src/collector/server-events.ts:113` |

## P0: Security

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-09 | **No brute-force protection on login or claim.** Setup token and hash are compared as plain strings, and malformed JSON throws a 500. | S | Rate limit by IP and email. `timingSafeEqual` for both comparisons. `app.onError` returns JSON 400 for bad bodies. Tests: the 6th failed login in a minute gets 429, and bad JSON gets 400. | `src/index.ts:62-68`, `src/auth/local.ts:37,90-131,223` |
| WS-10 | **Share links are full read keys.** They can open visits, visitor timelines, heatmaps and the instance-wide budget. Key `scopes` are stored but never checked. The iframe embed can't load, because `_headers` sends `frame-ancestors 'none'`. | M | A `share` scope allows only summary, timeseries and sources, enforced in `loadSite` or per route. `/embed/*` gets its own frame headers. Tests: a share key gets 403 on `/visits`, and an embed page can be framed. | `dashboard/src/views/site/Settings.vue:51,212`, `src/api/routes.ts:109,575,589`, `dashboard/public/_headers` |

## P1: Actionable data

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-15 | **Show the comparisons the API already returns.** Deltas for revenue, conversions and events are hidden, Overview ignores `sparkline`, and revenue is hardcoded to USD. | S | Every KPI shows the change vs the previous period, Overview cards draw sparklines, and money uses `reporting_currency`. Frontend only. | `src/api/queries.ts:92-103`, `dashboard/src/views/site/Summary.vue:21-31,131`, `Sources.vue:70`, `Overview.vue:101` |
| WS-16 | **Top movers.** The 3 to 5 biggest gains and losses by page, referrer, country and channel, at the top of Summary. | M | Breakdown and sources accept `compare=1`. Summary lists the movers with absolute and % change. | `src/api/queries.ts` |
| WS-17 | **Landing-page quality.** `sessions_daily` is rolled up by entry, channel and country, but the API reads only `dim='total'`. | M | A table of entry pages with sessions, bounce % and average duration, plus goal conversion per channel. High-traffic, high-bounce pages are flagged. | `src/api/queries.ts:115` |
| WS-18 | **A digest worth reading.** | M | Week-over-week change, goals, revenue, top mover and any anomaly. Webhook per site instead of one global `SLACK_WEBHOOK_URL`. Email is optional, behind a provider setting. | `src/cron/` digest |
| WS-19 | **Anomaly callouts.** | M | A day more than 30% off the 4-week same-weekday average gets a callout naming the referrers and sources behind it. | new |
| WS-20 | **Attention signals.** High-traffic pages where few readers reach 50% scroll, each linked to its heatmap. | S | Needs WS-14. | new |

## P1: Heatmap rebuild

The goal: a real full-page screenshot per path and device, with clicks and scroll over any date range.

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-11 | **Store clicks relative to the page, split by device.** The tracker divides `clientY` by the window height, so a click near the footer after scrolling lands near the bottom of the screen. Desktop and mobile share one grid. | M | The tracker sends a coarse page-relative cell (`pageY` over page height) plus a device class (mobile, tablet or desktop). `heat_daily` gets a `device` column (new migration). Still no raw coordinates and no screen size. Clicks from before the change can't be converted, and the UI says so. | `tracker/ws.ts:155-162`, `migrations/core/0004_heatmap.sql` |
| WS-12 | **Date-range heatmap API.** It takes one `day` today. The raw query has `LIMIT 5000` with no ORDER BY, so busy days drop whole paths. There's no per-path cap on rollup rows. | M | `from`/`to` sum `heat_daily` and `scroll_daily`, with the raw partition for today. The query is grouped and ordered with no silent truncation. Rollup keeps the top N paths per day. | `src/api/heatmap.ts:46,62`, `src/cron/rollup.ts:285-315` |
| WS-13 | **Self-hosted full-page screenshots.** The current preview calls WordPress `mshots`. That sends every page URL to a third party and captures only the top 1000px. | L | Cloudflare Browser Rendering captures the full page per path and device width. Images go to R2 and refresh daily or on demand, and the overlay aligns with WS-11 cells. Confirm Browser Rendering's free-plan limits before building. Public pages only, and the UI says so. | `dashboard/src/views/site/Heatmaps.vue:129-131` |
| WS-14 | **Scroll depth with a denominator.** Scroll counts events, not pageviews. Short pages fire `scroll.100` on load. | S | The report shows "% of pageviews reaching 25/50/75/100". Pages shorter than the window don't count as a full scroll. | `tracker/ws.ts:203-216`, `src/api/heatmap.ts` |

## P1: Dashboard UI/UX

Findings come from reading the code. Check each one against the running app (local, Playwright) before calling it fixed.

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-26 | **Range resets on every tab change.** | S | Nav links carry the range query. Playwright: set a range, switch 3 tabs, and the range holds. | `dashboard/src/views/SiteShell.vue:45-48`, `Summary.vue:12`, `Overview.vue:46` |
| WS-27 | **Navigation.** 12 flat tabs mix reports and settings. Retention is routed but has no tab, and only 2 of 9 breakdown dims have tabs. | M | Tabs are grouped (Reports, Behavior, Settings). Retention is removed, per `plan-dashboard-gaps.md`, and every remaining breakdown dim is reachable. | `dashboard/src/main.ts:46` |
| WS-28 | **States and errors.** Empty states show before the fetch finishes. There's no global 401 redirect, and deleting a goal or funnel has no confirmation or error handling. | S | Loading, empty and error are distinct states. A 401 sends you to login. Deletes ask first and show failures. | `dashboard/src/lib/api.ts`, `Goals.vue`, `Funnels.vue` |
| WS-29 | **Wide tables get clipped on mobile.** | S | Tables scroll sideways inside their card at 375px. | `dashboard/src/assets/design-tokens.css:227` |
| WS-30 | **Accessibility.** Accent link text is ~3.0:1, inputs drop their focus outline, buttons lack `:focus-visible`, the chart tooltip is hover-only, and `Chart.vue` uses raw hex. | M | Text meets AA (4.5:1). Every control shows visible focus, and chart values are reachable by keyboard. Chart colors come from tokens. | `design-tokens.css`, `dashboard/src/components/Chart.vue` |
| WS-31 | **Google Fonts leaks operator IPs.** | S | Fonts are self-hosted from the dashboard bundle. | `dashboard/index.html:7-9` |

## P2: Data features

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-21 | **Click-to-filter segments.** No filtering exists today. | L | Clicking a row filters every report by that value. Phase 1 covers one dimension on raw data for the last 3 days. Cross-dimension filters over longer ranges need 2-D rollups (design first). | new |
| WS-22 | **Custom properties and UTM arguments vanish after 3 days.** `props_daily` is never written, and the uncommitted `utm_args_daily` and `src/lib/utm.ts` aren't wired up or tested. | M | `closeDay` rolls up both, and the API and dashboard report them, with tests. | `migrations/core/0006_utm_args.sql`, `src/lib/utm.ts` |
| WS-23 | **Funnels, Visits and Live read only raw data (~3 days).** Funnels silently truncate longer ranges and cap at 20k rows. | M | Either funnel steps roll up daily, or every view states "last 3 days" and refuses longer ranges with a message. | `src/api/insights.ts:37-39`, `src/cron/rollup.ts:362-369` |
| WS-24 | **Teams don't work.** Only the claim flow creates a user. `PUT /members` needs an existing user, the email match is case-sensitive, and per-site `owner` is ignored. | M | Invite by email creates a viewer with a one-time set-password link. Emails match case-insensitively, and site-level owner works. | `src/auth/local.ts:58`, `src/api/routes.ts:499` |
| WS-25 | **No way to delete a site.** | S | DELETE removes the site and cascades to rollups and keys, with a confirmation that asks you to type the domain. | `src/api/routes.ts` |

## P1: Self-hosting and developer experience

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-32 | **Setup breaks for a new self-hoster.** The Quick Start skips dashboard and tracker installs. `wrangler.toml` commits real D1/KV IDs, the Deploy button says `YOUR-ORG`, and `npm run deploy` doesn't build. The R2 regex never matches, so backups never turn on. | M | A fresh clone on a fresh Cloudflare account reaches the claim screen by following the README alone, tested once by hand and written up. IDs move out of the committed toml. Also confirm `wrangler secret put` works before the first deploy. | `README.md:24,46`, `wrangler.toml:7-56`, `scripts/setup.mjs:176,274-290` |
| WS-33 | **CI gaps.** | S | ESLint, `vue-tsc`, a tracker gzip budget (2 KB), and `d1 migrations apply --local` all run in CI. The `rg` domain guard fails when ripgrep is missing. | `.github/workflows/ci.yml:23` |
| WS-34 | **MCP gaps.** `wispstat_sources` sends `by=` but the API reads `level`, and `zod` is undeclared. | S | Fix the param and declare zod. Add tools for goals, funnels, breakdown and timeseries. Remove the hardcoded demo URL from the MCP README. | `mcp/src/index.js:103-107` |
| WS-36 | **Test coverage.** The suite (67 tests) is green but misses the bugs above. | M | Tests exist for `runHourly`, `sessionRollup`, `funnelReport` against D1, `heatmapForDay`, `listVisits`/`visitSpan`, `/t`, `/c/forget`, `enforceLimits`, the salt TTL by time zone, login failures, and `parseUserAgent`/`isBot`. | `tests/` |

## P1: Domain and first-party tracking

| ID | Item | Size | Done when | Refs |
|----|------|------|-----------|------|
| WS-37 | **Move `heyeddi.com` DNS to Cloudflare (free plan).** | S | `heyeddi-infra/cloudflare-dns.tf` is written and planned, but not applied. Apply only the Cloudflare resources, compare records with `dig`, set the nameservers at Namesilo, then remove the GCP zone after ~24h. First decide the 7 `hi` Cloud Build destroys that appear in the same plan, which come from separate uncommitted infra edits. | `heyeddi-infra/cloudflare-dns.tf` |
| WS-38 | **Run the app and tracker on `heyeddi.com`.** | S | The Worker gets a custom domain for the app and a neutral tracker host (not `stats.` or `analytics.`). HeyEddi sites load `ws.js` first-party, and docs and snippets use the new host. | `docs/wispstat-domains.md` |

## P3: Cleanup

| ID | Item | Refs |
|----|------|------|
| WS-35a | `idem_YYYYMMDD` tables are created daily but never dropped. | `src/lib/partitions.ts:173`, `src/cron/rollup.ts:329-338` |
| WS-35b | `/a` origin check accepts only exact domain or `www.`, unlike `/e`. | `src/collector/attribution.ts:82-87` |
| WS-35c | `runScheduled` falls through after the digest cron and logs "Unhandled cron". | `src/cron/index.ts:92-95` |
| WS-35d | `visitTimeline` filters with `hex(vh) = ?` and scans the whole partition. Bind `x'..'` and add an index on `ev(sid, vh)`. | `src/api/visits.ts:238,254` |
| WS-35e | `GET /funnels` runs each funnel's scan one after another. | `src/api/routes.ts:612-617` |
| WS-35f | Consent pepper falls back to `SETUP_TOKEN`. | `src/collector/index.ts:220` |
| WS-35g | `payload.p` isn't type-checked (non-string → 500), goal PATCH and `allowed_origins` aren't validated. | `src/collector/index.ts`, `src/api/routes.ts` |

## Deferred (decided 2026-12-17)

- WS-13 self-hosted heatmap screenshots: skipped. It needs R2, and the owner chose not to enable R2 (it needs a card on file; no surprise-billing risk wanted). The heatmap keeps the `mshots` preview. Reopen if R2 is turned on.
- Nightly D1 backup to R2: skipped for the same reason. `wrangler.toml` keeps `[[r2_buckets]]` commented out. D1 Time Travel covers restores meanwhile.
- WS-32 hand run on a fresh Cloudflare account: deferred. It tests the README for other self-hosters. Reopen when others will deploy Wispstat.

## Later

- Import from Plausible or Google Analytics CSV
- 404 tracking (event from a `data-404` attribute)

## Out of scope (v1)

- Session replay or DOM snapshots
- Cross-day visitor identity (Retention needs a stored person id; this product doesn't keep one)
- Raw click coordinates or screen size in storage
