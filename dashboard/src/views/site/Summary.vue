<template>
  <div class="summary">
    <p v-if="error" class="error">{{ error }}</p>

    <div class="toolbar hero">
      <div>
        <p class="kicker">Signal desk</p>
        <h1>Metrics</h1>
        <p class="lede">Range totals, journeys, and attention — jump into detail when something looks off.</p>
      </div>
      <div class="actions">
        <router-link class="ghost" :to="linkTo(`/sites/${siteId}/visits`)">Visits</router-link>
        <router-link class="ghost" :to="linkTo(`/sites/${siteId}/heatmaps`)">Heatmaps</router-link>
        <router-link class="ghost" :to="linkTo(`/sites/${siteId}/live`)">Live</router-link>
      </div>
    </div>

    <div v-if="summary" class="meters">
      <article class="card metric">
        <p class="label">Visitors</p>
        <p class="value">{{ summary.visitors.toLocaleString() }}</p>
        <p v-if="summary.delta?.visitors != null" class="delta" :data-sign="sign(summary.delta.visitors)">
          {{ fmtDelta(summary.delta.visitors) }} vs prior
        </p>
      </article>
      <article class="card metric">
        <p class="label">Pageviews</p>
        <p class="value">{{ summary.pv.toLocaleString() }}</p>
        <p v-if="summary.delta?.pv != null" class="delta" :data-sign="sign(summary.delta.pv)">
          {{ fmtDelta(summary.delta.pv) }} vs prior
        </p>
      </article>
      <article class="card metric">
        <p class="label">Events</p>
        <p class="value">{{ summary.events.toLocaleString() }}</p>
        <p v-if="summary.delta?.events != null" class="delta" :data-sign="sign(summary.delta.events)">
          {{ fmtDelta(summary.delta.events) }} vs prior
        </p>
      </article>
      <article class="card metric">
        <p class="label">Conversions</p>
        <p class="value">{{ (summary.conversions ?? 0).toLocaleString() }}</p>
        <p v-if="summary.delta?.conversions != null" class="delta" :data-sign="sign(summary.delta.conversions)">
          {{ fmtDelta(summary.delta.conversions) }} vs prior
        </p>
      </article>
      <article class="card metric">
        <p class="label">Revenue</p>
        <p class="value">{{ money(summary.reporting_revenue ?? summary.revenue, summary.reporting_currency) }}</p>
        <p v-if="summary.delta?.revenue != null" class="delta" :data-sign="sign(summary.delta.revenue)">
          {{ fmtDelta(summary.delta.revenue) }} vs prior
        </p>
      </article>
      <article
        v-if="summary.sessions"
        class="card metric"
        title="Approximate same-day sessions. Shared IPs merge visitors; sessions end at midnight site time."
      >
        <p class="label">Sessions <small>approx</small></p>
        <p class="value">{{ summary.sessions.sessions.toLocaleString() }}</p>
        <p class="muted">{{ summary.sessions.pages_per_visit ?? '—' }} ppv · bounce {{ bounce }}</p>
      </article>
    </div>

    <div class="card">
      <div class="chart-head">
        <h2>{{ metricLabel }} over range</h2>
        <label>Show
          <select v-model="metric">
            <option value="pv">Pageviews</option>
            <option value="visitors">Visitors</option>
            <option value="events">Events</option>
            <option value="revenue">Revenue</option>
          </select>
        </label>
      </div>
      <Chart :points="series" :label="metricLabel" />
      <p v-if="metric === 'revenue'" class="hint">
        Revenue is the sum of goal values. Send <code>wispstat('event', 'purchase', { value: 49 })</code>
        and add a goal whose pattern is that event name. See <router-link to="/docs#events">Docs</router-link>.
      </p>
    </div>

    <div class="grid two">
      <Breakdown title="Top pages" dim="path" />
      <section class="card">
        <h2>Top sources</h2>
        <ul class="sources">
          <li v-for="row in sourceRows" :key="row.channel">
            <span>{{ row.channel }}</span>
            <span class="muted">{{ row.visitors.toLocaleString() }} visitors</span>
          </li>
        </ul>
        <p v-if="!sourceRows.length" class="empty">No sources in this range.</p>
        <router-link class="text-link" :to="linkTo(`/sites/${siteId}/sources`)">Full sources →</router-link>
      </section>
    </div>

    <p v-if="filterNote" class="hint">{{ filterNote }}</p>

    <section v-if="!filter" class="card movers">
      <h2>Top movers</h2>
      <p class="hint">Biggest changes against the previous period of the same length.</p>
      <div class="mover-grid">
        <div v-for="group in movers" :key="group.dim">
          <h3>{{ moverTitle(group.dim) }}</h3>
          <ul v-if="group.gains.length || group.losses.length" class="mover-list">
            <li v-for="row in group.gains" :key="`up-${row.k}`" data-sign="up">
              <span class="name">{{ row.k }}</span>
              <span class="change">+{{ row.change.toLocaleString() }} <small>{{ movePct(row.pct) }}</small></span>
            </li>
            <li v-for="row in group.losses" :key="`down-${row.k}`" data-sign="down">
              <span class="name">{{ row.k }}</span>
              <span class="change">{{ row.change.toLocaleString() }} <small>{{ movePct(row.pct) }}</small></span>
            </li>
          </ul>
          <p v-else class="empty">No change.</p>
        </div>
      </div>
    </section>

    <section v-if="!filter && anomalies.length" class="card anomalies">
      <h2>Unusual days</h2>
      <p class="hint">Days more than 30% away from the same weekday over the 4 weeks before.</p>
      <ul class="mover-list">
        <li v-for="item in anomalies" :key="item.day" :data-sign="item.direction">
          <span class="name">
            {{ dayLabel(item.day) }}: {{ item.visitors.toLocaleString() }} visitors, usually {{ Math.round(item.baseline).toLocaleString() }}
            <small v-if="item.drivers.length"> Because of {{ item.drivers.map((d) => `${d.referrer} (${d.change > 0 ? '+' : ''}${Math.round(d.change)})`).join(', ') }}</small>
          </span>
          <span class="change">{{ item.change > 0 ? '+' : '' }}{{ Math.round(item.change * 100) }}%</span>
        </li>
      </ul>
    </section>

    <section v-if="!filter" class="card attention">
      <h2>Pages readers leave early</h2>
      <p class="hint">Busy pages where fewer than 1 in 5 views scroll halfway. Counts closed days only, so today is left out.</p>
      <ul v-if="attention.length" class="mover-list">
        <li v-for="page in attention" :key="page.path">
          <span class="name">{{ page.path }}</span>
          <span class="change">
            {{ Math.round(page.reach_50 * 100) }}% reach 50% <small>of {{ page.views.toLocaleString() }} views</small>
            <router-link :to="heatLink(page.path)">Heatmap</router-link>
          </span>
        </li>
      </ul>
      <p v-else class="empty">No page stands out. Short pages and pages with few views are skipped.</p>
    </section>

    <section v-if="!filter" class="card landing">
      <h2>Landing pages</h2>
      <p v-if="landing && !landing.enabled" class="empty">
        Sessions are off for this site. Turn them on in <router-link :to="linkTo(`/sites/${siteId}/settings`)">Settings</router-link> to see entry pages.
      </p>
      <template v-else-if="landing">
        <p class="hint">Where visits start. Flagged pages are busy and most visitors leave after one page.</p>
        <div class="table-wrap">
          <table v-if="landing.pages.length">
            <thead>
              <tr><th>Entry page</th><th>Sessions</th><th>Bounce</th><th>Avg time</th><th>Pages</th></tr>
            </thead>
            <tbody>
              <tr v-for="page in landing.pages" :key="page.path" :class="{ flagged: page.attention }">
                <td>{{ page.path }} <strong v-if="page.attention" class="flag">Check this page</strong></td>
                <td>{{ page.sessions.toLocaleString() }}</td>
                <td>{{ Math.round(page.bounce_rate * 100) }}%</td>
                <td>{{ page.avg_duration_s == null ? '—' : `${page.avg_duration_s}s` }}</td>
                <td>{{ page.pages_per_session }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty">No sessions in this range.</p>
        </div>
        <h3>Goal conversion by channel</h3>
        <div class="table-wrap">
          <table v-if="landing.channels.length">
            <thead>
              <tr><th>Channel</th><th>Visitors</th><th>Converted</th><th>Rate</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in landing.channels" :key="row.channel">
                <td>{{ row.channel }}</td>
                <td>{{ row.visitors.toLocaleString() }}</td>
                <td>{{ row.converters.toLocaleString() }}</td>
                <td>{{ Math.round(row.conversion_rate * 1000) / 10 }}%</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty">No channels in this range.</p>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import Chart from '../../components/Chart.vue';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';
import Breakdown from './BreakdownList.vue';

const route = useRoute();
const siteId = computed(() => String(route.params.siteId));
const { qs, filter, linkTo, from: rangeFrom, to: rangeTo } = useRange();
const filterNote = ref('');
const summary = ref<{
  visitors: number;
  pv: number;
  events: number;
  conversions?: number;
  revenue: number;
  reporting_revenue?: number;
  reporting_currency?: string;
  delta?: Record<'visitors' | 'pv' | 'events' | 'conversions' | 'revenue', number | null>;
  sessions: { sessions: number; pages_per_visit?: number; bounce_rate?: number } | null;
} | null>(null);
const series = ref<Array<{ label: string; value: number }>>([]);
const metric = ref<'pv' | 'visitors' | 'events' | 'revenue'>('pv');
const metricLabel = computed(() => ({ pv: 'Pageviews', visitors: 'Visitors', events: 'Events', revenue: 'Revenue' }[metric.value]));
const sourceRows = ref<Array<{ channel: string; visitors: number }>>([]);
const error = ref('');
interface MoverRow { k: string; change: number; pct: number | null }
const movers = ref<Array<{ dim: string; gains: MoverRow[]; losses: MoverRow[] }>>([]);
const anomalies = ref<Array<{ day: string; visitors: number; baseline: number; change: number; direction: 'up' | 'down'; drivers: Array<{ referrer: string; change: number }> }>>([]);
const attention = ref<Array<{ path: string; views: number; reach_50: number }>>([]);
const landing = ref<{
  enabled: boolean;
  pages: Array<{ path: string; sessions: number; bounce_rate: number; avg_duration_s: number | null; pages_per_session: number; attention: boolean }>;
  channels: Array<{ channel: string; visitors: number; converters: number; conversion_rate: number }>;
} | null>(null);

const bounce = computed(() => {
  const rate = summary.value?.sessions?.bounce_rate;
  if (rate == null) return '—';
  return `${Math.round(rate * 100)}%`;
});

function dayLabel(day: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function money(value: number, currency?: string | null) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(value || 0);
}

function heatLink(path: string) {
  return { path: `/sites/${siteId.value}/heatmaps`, query: { from: rangeFrom.value, to: rangeTo.value, path } };
}

function moverTitle(dim: string) {
  return { path: 'Pages (views)', ref_host: 'Referrers (visitors)', country: 'Countries (visitors)', channel: 'Channels (visitors)' }[dim] || dim;
}

function movePct(pct: number | null) {
  if (pct == null) return 'new';
  return `${pct > 0 ? '+' : ''}${Math.round(pct * 1000) / 10}%`;
}

function sign(n: number | null) {
  if (n == null) return 'flat';
  if (n > 0) return 'up';
  if (n < 0) return 'down';
  return 'flat';
}

function fmtDelta(n: number | null) {
  if (n == null) return 'n/a';
  const pct = Math.round(n * 1000) / 10;
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

async function load() {
  const id = route.params.siteId;
  try {
    const [sum, times, sources, moved, land, attn, anom] = await Promise.all([
      api<{ data: typeof summary.value; filter?: { partial: boolean; covered_from: string | null } }>(`/api/v1/sites/${id}/summary?${qs.value}`),
      api<{ data: Array<{ t: string; value: number }> }>(`/api/v1/sites/${id}/timeseries?metric=${metric.value}&grain=day&${qs.value}`),
      api<{ data: Array<{ channel: string; visitors: number }> }>(`/api/v1/sites/${id}/sources?level=channel&${qs.value}`),
      api<{ data: typeof movers.value }>(`/api/v1/sites/${id}/movers?${qs.value}`),
      api<{ data: NonNullable<typeof landing.value> }>(`/api/v1/sites/${id}/landing?${qs.value}`),
      api<{ data: { pages: typeof attention.value } }>(`/api/v1/sites/${id}/attention?${qs.value}`),
      api<{ data: { callouts: typeof anomalies.value } }>(`/api/v1/sites/${id}/anomalies?${qs.value}`),
    ]);
    anomalies.value = anom.data.callouts;
    attention.value = attn.data.pages;
    movers.value = moved.data;
    landing.value = land.data;
    summary.value = sum.data;
    filterNote.value = sum.filter?.partial
      ? `Filtered counts start ${sum.filter.covered_from ?? 'later than this range'}: only the last few days are kept per visitor. Change and trend figures are not available while filtered.`
      : filter.value ? 'Change and trend figures are not available while filtered.' : '';
    series.value = times.data.map((point) => ({
      label: dayLabel(String(point.t)),
      value: Number(point.value) || 0,
    }));
    sourceRows.value = sources.data.slice(0, 8);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load this site';
  }
}

onMounted(load);
watch([qs, metric], load);
</script>

<style scoped>
.kicker {
  margin: 0 0 0.25rem;
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--app-link);
}
.hero {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  align-items: end;
}
.hero h1 { margin: 0; }
.lede {
  margin: 0.35rem 0 0;
  color: var(--app-text-muted);
  max-width: 36rem;
}
.actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.ghost {
  border: 1px solid var(--app-border);
  padding: 0.45rem 0.85rem;
  border-radius: 999px;
  color: var(--app-text);
}
.meters {
  display: grid;
  gap: 0.85rem;
  grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
}
.metric .label {
  margin: 0;
  color: var(--app-text-muted);
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.metric .value {
  margin: 0.35rem 0 0;
  font-size: 1.55rem;
  font-weight: 600;
}
.delta { margin: 0.25rem 0 0; font-size: 0.8rem; }
.delta[data-sign='up'] { color: var(--app-accent); }
.delta[data-sign='down'] { color: var(--app-danger); }
.muted { color: var(--app-text-muted); font-size: 0.85rem; margin: 0.25rem 0 0; }
.two {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
}
.sources { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
.sources li { display: flex; justify-content: space-between; gap: 1rem; }
.text-link { display: inline-block; margin-top: 0.75rem; color: var(--app-accent-ink); }
.chart-head { display: flex; justify-content: space-between; gap: 1rem; align-items: end; flex-wrap: wrap; }
.chart-head h2 { margin: 0; }
.chart-head select { max-width: 12rem; }
.hint { color: var(--app-text-muted); font-size: 0.9rem; }
.empty { color: var(--app-text-muted); }

.table-wrap { overflow-x: auto; }
.movers h2, .anomalies h2, .attention h2, .landing h2 { margin-top: 0; }
.movers h3, .landing h3 {
  margin: 1rem 0 0.4rem;
  font-size: 0.85rem;
  color: var(--app-text-muted);
}
.mover-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: 1rem 1.5rem;
}
.mover-list { list-style: none; margin: 0; padding: 0; }
.mover-list li {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.3rem 0;
  border-bottom: 1px solid var(--app-border);
}
.mover-list .name { overflow-wrap: anywhere; }
.mover-list .change { white-space: nowrap; font-family: var(--app-font-mono); }
.mover-list .change a { margin-left: 0.75rem; font-family: var(--app-font-body); }
.mover-list [data-sign='up'] .change { color: var(--app-ok); }
.mover-list [data-sign='down'] .change { color: var(--app-danger); }
.flagged td { background: var(--app-accent-soft); }
.flag {
  margin-left: 0.4rem;
  font-size: 0.75rem;
  color: var(--app-accent-ink);
}
</style>
