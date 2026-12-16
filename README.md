# HeyEddi Wispstat

Privacy-first, cookie-free web analytics running entirely on Cloudflare (Workers + D1 + KV). Open source (MIT), self-hosted, no tracking across sites, no selling data.

**HeyEddi hosts:** marketing `https://wispstat.heyeddi.com` (Firebase) · app/API/`ws.js` `https://heyeddi-wispstat.heyeddi.workers.dev` (Worker). Details: [`docs/wispstat-domains.md`](docs/wispstat-domains.md).

## Features

- **Cookie-free by default**: Daily visitor hashing with ephemeral salts
- **First-touch attribution**: Source, medium, campaign, referrer per visitor-day
- **Privacy-first**: No IPs stored, no cross-site tracking, optional DNT/GPC respect
- **Goals & conversions**: Event and path goals with per-source conversion rates
- **Event values**: Optional numeric value for revenue tracking
- **Self-hosted**: Runs on your own Cloudflare account
- **Free tier friendly**: target ~50k pageviews/day on Cloudflare Free. The current rate limiter and hourly rollups use more of the daily caps than that target allows; fixes are tracked in `.heyeddi/docs/product/backlog.md` (WS-05 to WS-08)
- **Tiny tracker**: ≤2KB gzipped, no dependencies

## Quick Start

### Manual setup (tested path)

Requirements: Node.js 20 or newer, and a Cloudflare account you are signed in to with `npx wrangler login`.

```bash
git clone https://github.com/HeyEddi-com/heyeddi-wispstat
cd heyeddi-wispstat
npm install
(cd dashboard && npm install)
(cd tracker && npm install)

npm run setup
```

`npm run setup` does these steps in order:
1. Creates the D1 databases (CORE, INGEST) and the KV namespace (SALTS), and writes their IDs into `wrangler.toml`.
2. Offers to create an R2 bucket for nightly backups. Say no if R2 is not enabled on your account yet. You can add it later.
3. Generates `SETUP_TOKEN`, `SESSION_SECRET` and `TOKEN_KEY`, and uploads them with `wrangler secret put`. It prints the setup token once. Save it.
4. Applies the migrations, builds the dashboard and tracker, and deploys the Worker.

Add `--no-deploy` (`npm run setup -- --no-deploy`) to stop before the deploy.

To deploy again later, run `npm run deploy`. It builds first, applies any new migrations to both databases, then deploys. `npm run predeploy` runs the type checks, lint, tests, build and tracker size check first.

### Deploy button

The Deploy to Cloudflare button (`https://deploy.workers.cloudflare.com/?url=https://github.com/HeyEddi-com/heyeddi-wispstat`) can create the resources for you, but it has not been tested end to end on a fresh account for this repository. If you use it, check that the build ran (`npm run build`), that both databases have their migrations applied (`npx wrangler d1 migrations list CORE --remote`), and that the three secrets exist (`npm run check:secrets`).

### First-Run Claim

1. Visit your Worker URL (e.g., `https://wispstat.your-account.workers.dev`)
2. Enter the `SETUP_TOKEN` printed by the setup script
3. Create your owner email + password (≥12 chars)
4. Add your first site

### Add Analytics to Your Site

After adding a site, you'll get a snippet like:

```html
<script defer src="https://your-instance.workers.dev/ws.js" data-site="s_k7q2m9x4t8p3w6ab"></script>
```

The `data-site` is a randomly generated public site ID. Place it in your `<head>` or before `</body>`.

## Configuration

### Environment Variables (wrangler.toml)

- `DEFAULT_TZ`: Default timezone for new sites (default: `UTC`)
- `PUBLIC_BASE_URL`: Optional override for the instance URL

Auth defaults to **local** email+password (claim → login cookie). Firebase ID tokens and Cloudflare Access are optional; see the secrets below.

### Secrets (wrangler secret put or .dev.vars)

Required (`npm run check:secrets` fails without all three; the setup script generates the last two):
- `SETUP_TOKEN`: Token for first-run claim (≥32 chars)
- `SESSION_SECRET`: Session encryption key
- `TOKEN_KEY`: Visit token encryption (v1.2 feature)

Optional:
- `CF_API_TOKEN`, `CF_ACCOUNT_ID`: Nightly R2 backups
- `SLACK_WEBHOOK_URL`: Weekly Slack digest (Mondays 15:00 UTC) for sites with the digest turned on and no webhook of their own
- `FIREBASE_PROJECT_ID`: Sign in with Firebase (invite the email first)
- `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`: Sign in through Cloudflare Access
- `SERVICE_KEY`: Owner access for another server through the `x-ws-service` header (see below)

### MCP (agent access)

Thin stdio MCP in `mcp/` that uses a site **read API key**. See `mcp/README.md`.

### Account keys (made in the dashboard)

Sign in, open **API keys** in the top bar, and create a key. It starts with `wsa_`, is shown once, and goes in the same `x-ws-service` header as the service key below. It has owner access: add sites (`POST /api/v1/sites`), read every site (`/api/v1/overview`, `/api/v1/sites/<id>/summary`), and make share links for iframes (`POST /api/v1/sites/<id>/api-keys` with `{"kind":"share"}`, then use `/embed/<site_id>?key=<key>`). Revoke a key from the same page. A key cannot make or revoke keys.

### Service key (server-to-server API)

A login session is the only other way to create sites or read `/api/v1/overview`. A server that needs those calls (for example a platform that adds a site for each website it hosts) uses the service key.

1. Make a value: `openssl rand -hex 32`
2. Set it on the Worker: `wrangler secret put SERVICE_KEY` and paste the value.
3. The server sends `x-ws-service: <value>` on every `/api/v1` request. On `POST`, `PATCH`, `PUT` and `DELETE` it also sends `x-ws-csrf: 1`.

The service key has full owner access to every site on the instance. Keep it on the server only.

- The header is refused (`401 invalid_key`) when `SERVICE_KEY` is unset or shorter than 32 characters.
- A wrong value gets `401 invalid_key`.
- The value is compared as a SHA-256 digest in constant time.
- To rotate, run `wrangler secret put SERVICE_KEY` with a new value, then update the calling server. The old value stops working as soon as the secret changes.
- To turn it off, run `wrangler secret delete SERVICE_KEY`.

Example:

```bash
curl -X POST https://your-instance/api/v1/sites \
  -H "x-ws-service: $WISPSTAT_SERVICE_KEY" -H "x-ws-csrf: 1" -H "content-type: application/json" \
  -d '{"name":"Example","domain":"example.com","tz":"UTC"}'
# 201 {"site_id":"s_...","snippet":"<script defer src=\".../ws.js\" data-site=\"s_...\"></script>"}
```

## Tracker API

```html
<!-- Attributes -->
<script defer 
  src="https://your-instance/ws.js"
  data-site="s_..."
  data-api="https://your-instance/e"
  data-spa="auto"
  data-hash-mode
  data-respect-dnt
  data-exclude="/admin,/preview"
  data-mask="/u/*,/invoice/*"
></script>
```

```js
// Queue stub (for early calls)
window.wispstat = window.wispstat || function() {
  (wispstat.q = wispstat.q || []).push(arguments);
};

// Track pageview (auto by default)
wispstat('pageview');

// Track custom event
wispstat('event', 'signup');

// Event with value (site currency)
wispstat('event', 'purchase', { value: 49.90 });
```

## Privacy Model

### What is stored

| Data | Handling |
|------|----------|
| IP address | Hashed in memory only; never stored |
| User-Agent | Parsed to coarse device/browser/OS; raw UA never stored |
| Visitor ID | `vh` = SHA-256(salt + site + IP + UA), first 16 bytes. Salt rotates daily and expires 6h after day ends |
| URL | Pathname only (no query/hash unless `data-hash-mode`) |
| Referrer | Hostname only |
| UTM params | Lowercased, length-limited, email-like values rejected |
| Language | Base language only (e.g., `en`, `es`, `pt`), never full list or region |
| Country | Two-letter country code from Cloudflare's edge; no city or region |
| Timestamps | Server time only |
| Custom events | Name + optional numeric value, plus up to 3 properties you allow in Settings → Event properties |

### What is **never** collected

- Cookies, localStorage, sessionStorage, IndexedDB
- Canvas, fonts, screen size, viewport, timezone, hardware info (heatmaps send only a three-way device class: mobile, tablet or desktop)
- Full language list, installed plugins, battery, connection type
- Client-side IDs, Firebase Analytics
- Third-party requests
- Raw IPs, User-Agents, emails, user IDs, query strings

### Legal Notes (not legal advice)

- Raw visitor data (pseudonymous) lives ~3 days, then dropped
- Aggregates kept indefinitely
- **Time Travel:** D1 history retains deleted rows for 7 days (Free) / 30 days (Paid)
- IP is processed transiently; Cloudflare sees it as network processor
- GDPR/ePrivacy applicability is not verified: get legal counsel for your jurisdiction
- See `templates/privacy-page.md` for a template notice

## Free Tier Limits

**Cloudflare Workers Free:**
- 100,000 requests/day (account-wide)
- 100,000 D1 rows written/day
- 5M D1 rows read/day

**Ceiling:** ~50k pageviews/day per instance at typical visitor-to-pageview ratios.

**Upgrade path:** Workers Paid removes daily caps (50M rows written/month included).

## Backups

1. **Time Travel** (built-in, always on): Restore to any minute within 7 days (Free) / 30 days (Paid)
   ```bash
   wrangler d1 time-travel restore wispstat-core --timestamp=<unix-seconds>
   ```

2. **R2 backups** (optional, nightly): Set `CF_API_TOKEN` and `CF_ACCOUNT_ID` secrets

3. **Manual export:**
   ```bash
   wrangler d1 export wispstat-core --remote --output=backup.sql
   ```

## Development

```bash
# Install dependencies
npm install
cd dashboard && npm install && cd ..
cd tracker && npm install && cd ..
cd mcp && npm install && cd ..

# Local dev
npm run dev

# Build / typecheck / tests
npm run build
npm run typecheck
npm test

# Pre-deploy gate (typecheck + tests + build + secrets + mcp syntax)
npm run predeploy
# CI without wrangler login:
npm run predeploy -- --skip-secrets

# Smoke against a Worker URL (deep checks via env; see docs/production-deploy.md)
npm run smoke -- https://….workers.dev
npm run smoke:mcp   # needs WISPSTAT_BASE_URL + WISPSTAT_API_KEY
npm run check:secrets
```

## Project Structure

```
├── src/
│   ├── index.ts           # Main Worker entry
│   ├── collector/         # POST /e endpoint
│   ├── api/               # Read API
│   ├── cron/              # Scheduled jobs
│   ├── auth/              # Authentication
│   └── lib/               # Shared utilities
├── dashboard/             # Vue 3 SPA
├── tracker/               # Tracker script (ws.js)
├── migrations/
│   ├── core/              # CORE schema
│   └── ingest/            # INGEST schema
├── scripts/               # Setup, smoke tests
├── templates/             # Privacy page template
├── branding.config.ts     # Centralized naming
├── wispstat.config.ts    # App configuration
└── wrangler.toml          # Cloudflare config
```

## Roadmap

**Weeks 0-2 MVP (current):**
- [x] Repo scaffold, migrations, config
- [x] Tracker script (cookie-free, SPA support, language, value, DNT/GPC)
- [x] Collector endpoint with validation, bot filtering, visitor hashing, attribution
- [x] SETUP_TOKEN claim flow and local auth
- [x] Rollup jobs (cron: hourly, nightly)
- [x] Read API endpoints (visits, heatmap, share keys)
- [x] Dashboard (claim, overview, visits, heatmaps, sources, goals, export)
- [x] Unit tests, deep smoke, MCP smoke, secrets check, CI predeploy

**v1.1:**
- [x] Approximate same-day sessions (30-minute gap, computed at day close)
- [x] `POST /a` and `wispstat('attribution')`
- [x] Optional upgrade of a Direct first touch

**v1.2 to v1.4 (in tree):**
- [x] Server-to-server events with visit token (`POST /t`, `POST /api/v1/server/events`)
- [x] Capped allowed event properties (`prop_defs`, `p1..p3`)
- [x] Optional consented mode (`ws-consent.js`, `POST /c/forget`)

## Contributing

Contributions welcome! Please open an issue first to discuss major changes.

## Security

Report vulnerabilities **privately** to [security@heyeddi.com](mailto:security@heyeddi.com)
(heyeddi.com catch-all). Do not file public issues with exploit details.

Full policy (how to report securely + self-host hardening): [`SECURITY.md`](SECURITY.md).

## License

MIT License - see [LICENSE](LICENSE).

## Acknowledgements

- Spec & implementation: Eddi Sanchez (HeyEddi)
- Inspired by [hayaran/Edgemetry](https://github.com/hayaran/Edgemetry) (MIT). WispStat is a from-scratch implementation with no upstream code copied.
