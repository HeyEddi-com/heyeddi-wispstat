# Dashboard gap close

**Date:** 2026-11-06

Extend existing modules. No new service layer. Reuse `listVisits`, `utm_links`, `closeDay`, and `partitionTables` (see reuse-catalog).

## Visits

`visitSpan` already calls `listVisits` per day for the chart, then returns only the `to` day as the list. Merge those day results once: stamp `day` on each row, sort by `start_ts`, cap at 100. Timeline requests that row's day. Empty copy only when the merged list is empty. A day table under the chart shows visits, pageviews, and events for every day in the range.

## UTM

`sources_daily` has source, medium, and campaign. Term and content already sit on the visit partition. Add `utm_args_daily` and write it from the same `closeDay` visitor query, grouped by all five arguments. Read path: raw partition for a day that still exists, else `utm_args_daily`, else `sources_daily` with blank term and content. Merge in `src/lib/utm.ts`. The UTM page lists all five. The generator stays a dialog and gains content and term. A saved link's count matches every UTM value that link set, and shows visitors and pageviews.

## Campaigns

A campaign is still `utm_campaign`. Sources gets New campaign, which POSTs the existing `utm-links` route (name, source, medium, landing URL). Saved campaigns list under the table with visitor counts, including zero. Docs stop saying campaigns cannot be created.

## Retention

Remove the dashboard route, the view, and `GET /retention`. Cross-day return needs a stored person id. This product does not keep one. `wispstat.config.ts` `retention` stays; that key is backup prune, not this report.

## Heatmaps

> **Superseded 2026-11-16** by backlog WS-11 to WS-14 (`../product/backlog.md`). The `mshots` preview sends page URLs to a third party and shows only the top of the page, so it can't line up with clicks placed on the whole page. The section below describes the interim UI only.

Lede matches the docs: page preview, clicks on top, Refresh page. The 12×12 overlay draws only when the preview image loaded. If the shot fails, say so and list the clicked regions. No new screenshot service.
