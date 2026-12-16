# Wispstat MCP

Thin stdio MCP for HeyEddi Wispstat. Agents query your Worker over the existing **read API key** - no Slack digest.

## Setup

1. In the dashboard: site → Settings → create a **read** API key (empty origins = any).
2. Install deps:

```bash
cd mcp && npm install
```

3. Cursor / MCP client config example:

```json
{
  "mcpServers": {
    "wispstat": {
      "command": "node",
      "args": ["/ABS/PATH/heyeddi-wispstat/mcp/src/index.js"],
      "env": {
        "WISPSTAT_BASE_URL": "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev",
        "WISPSTAT_API_KEY": "wsk_s_…_…"
      }
    }
  }
}
```

## Tools

| Tool | Purpose |
|------|---------|
| `wispstat_budget` | Today’s write/request budget estimate |
| `wispstat_summary` | Site KPIs for a range |
| `wispstat_sources` | Channels, sources or campaigns (`level`), optionally with one goal |
| `wispstat_timeseries` | A metric per day or hour |
| `wispstat_breakdown` | Top values of one dimension |
| `wispstat_goals` | Goals and conversions |
| `wispstat_funnels` | Funnel steps (recent raw data only) |
| `wispstat_movers` | Biggest gains and losses against the previous period |
| `wispstat_anomalies` | Unusual days and the referrers behind them |
| `wispstat_landing` | Entry pages and conversion by channel |
| `wispstat_attention` | Busy pages where few readers scroll halfway |
| `wispstat_live` | Last ~30 minutes |
| `wispstat_visits` | Filtered same-day journeys |
| `wispstat_visit_timeline` | One visitor-hash timeline |
| `wispstat_heatmap` | Aggregate click grid by device + scroll depth as a share of pageviews |

`site_id` is optional when the key embeds it (`wsk_<siteId>_…`).
