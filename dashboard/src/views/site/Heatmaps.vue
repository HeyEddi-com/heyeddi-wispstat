<template>
  <div class="heat">
    <div class="toolbar hero">
      <div>
        <p class="kicker">Attention map</p>
        <h1>Heatmaps</h1>
        <p class="lede">
          Where visitors click and how far they scroll. No screenshots and no session replay.
          Each cell is a part of the whole page (12 by 12, top to bottom), counted per device type.
        </p>
      </div>
    </div>

    <p v-if="error" class="error">{{ error }}</p>

    <form class="card filters" @submit.prevent="reload">
      <label>From <input v-model="from" type="date" required /></label>
      <label>To <input v-model="to" type="date" required /></label>
      <label>
        Device
        <select v-model="device">
          <option value="all">All devices</option>
          <option value="desktop">Desktop</option>
          <option value="tablet">Tablet</option>
          <option value="mobile">Mobile</option>
        </select>
      </label>
      <label>
        Path
        <select v-model="path">
          <option value="">Top path automatically</option>
          <option v-for="row in paths" :key="row.path" :value="row.path">
            {{ row.path }} ({{ row.events }})
          </option>
        </select>
      </label>
      <div class="apply-field">
        <span aria-hidden="true">Apply</span>
        <div class="apply-row">
          <button type="submit">Apply</button>
        </div>
      </div>
    </form>

    <div class="layout">
      <section class="card map-card">
        <div class="map-head">
          <h2>{{ data?.path || '-' }}</h2>
          <span class="muted">{{ clickTotal.toLocaleString() }} clicks · busiest cell {{ data?.max_clicks || 0 }}</span>
        </div>
        <div class="stage">
          <span class="edge top">Top of page</span>
          <span class="edge bottom">Bottom of page</span>
          <div
            class="overlay"
            role="img"
            :aria-label="`Click intensity for ${data?.path || 'path'}`"
            :style="{ gridTemplateColumns: `repeat(${gridSize}, 1fr)` }"
          >
            <div
              v-for="cell in matrix"
              :key="`${cell.gx}-${cell.gy}`"
              class="cell"
              :title="`${cell.clicks} clicks`"
              :style="{ opacity: cell.clicks ? 0.15 + 0.85 * (cell.clicks / (data?.max_clicks || 1)) : 0 }"
            />
          </div>
        </div>
        <p v-if="data && !(data.cells || []).length" class="empty">No click heat for this range, device and path yet.</p>
        <p v-if="data?.legacy_clicks" class="note">
          {{ data.legacy_clicks.toLocaleString() }} clicks from before this change are not drawn. They were measured against the screen, not the page, and cannot be converted.
        </p>
        <p v-if="data?.truncated" class="note">This range has more data than one request returns. Narrow the dates.</p>
      </section>

      <aside class="side">
        <section class="card">
          <h2>Scroll depth</h2>
          <p class="muted">Share of {{ (data?.pageviews || 0).toLocaleString() }} pageviews that reached each depth. Pages that fit in the window are not counted as scrolled.</p>
          <ul class="scrolls">
            <li v-for="row in data?.scroll_depth || []" :key="row.depth">
              <span>{{ row.depth }}%</span>
              <div class="bar"><i :style="{ width: `${Math.min(100, row.pct * 100)}%` }" /></div>
              <span class="mono">{{ Math.min(100, Math.round(row.pct * 100)) }}%</span>
            </li>
          </ul>
        </section>
        <section class="card">
          <h2>Clicks by device</h2>
          <ul class="paths">
            <li v-for="name in ['desktop', 'tablet', 'mobile']" :key="name">
              <span>{{ name }}</span>
              <span class="muted">{{ (data?.devices?.[name] || 0).toLocaleString() }}</span>
            </li>
          </ul>
        </section>
        <section class="card">
          <h2>Hot paths</h2>
          <ul class="paths">
            <li v-for="row in paths" :key="row.path">
              <button type="button" class="linkish" @click="pickPath(row.path)">{{ row.path }}</button>
              <span class="muted">{{ row.events }}</span>
            </li>
          </ul>
          <p v-if="!paths.length" class="empty">No heat/scroll events yet.</p>
        </section>
        <section class="card metrics">
          <h2>How to read this</h2>
          <ul class="plain">
            <li>Brighter cells are parts of the page with more primary clicks.</li>
            <li>The grid is coarse on purpose. It is not a pixel-exact overlay.</li>
            <li>Disable with <code>data-heatmap="false"</code> on the snippet.</li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';

interface HeatBody {
  from: string;
  to: string;
  host?: string;
  device: string;
  truncated: boolean;
  legacy_clicks: number;
  pageviews: number;
  devices: Record<string, number>;
  path: string;
  grid_size: number;
  source: 'raw' | 'rollup' | 'mixed';
  max_clicks: number;
  cells: Array<{ gx: number; gy: number; clicks: number }>;
  scroll_depth: Array<{ depth: number; events: number; pct: number }>;
  paths: Array<{ path: string; events: number }>;
}

const route = useRoute();
const range = useRange();
const from = ref(range.from.value);
const to = ref(range.to.value);
const device = ref('all');
const path = ref(typeof route.query.path === 'string' ? route.query.path : '');
const data = ref<HeatBody | null>(null);
const error = ref('');
const gridSize = computed(() => data.value?.grid_size || 12);
const paths = computed(() => data.value?.paths || []);
const clickTotal = computed(() => (data.value?.cells || []).reduce((sum, cell) => sum + cell.clicks, 0));

const matrix = computed(() => {
  const size = gridSize.value;
  const map = new Map((data.value?.cells || []).map((c) => [`${c.gx}:${c.gy}`, c.clicks]));
  const out: Array<{ gx: number; gy: number; clicks: number }> = [];
  for (let gy = 0; gy < size; gy++) {
    for (let gx = 0; gx < size; gx++) {
      out.push({ gx, gy, clicks: map.get(`${gx}:${gy}`) || 0 });
    }
  }
  return out;
});

function pickPath(next: string) {
  path.value = next;
  reload();
}

async function reload() {
  error.value = '';
  try {
    const params = new URLSearchParams({ from: from.value, to: to.value, device: device.value });
    if (path.value) params.set('path', path.value);
    data.value = await api<HeatBody>(`/api/v1/sites/${route.params.siteId}/heatmap?${params}`);
    if (!path.value && data.value.path) path.value = data.value.path;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load heatmap';
    data.value = null;
  }
}

onMounted(reload);
</script>

<style scoped>
.kicker {
  margin: 0 0 0.25rem;
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--app-accent);
}
.hero h1 { margin: 0; }
.lede {
  margin: 0.35rem 0 0;
  color: var(--app-text-muted);
  max-width: 42rem;
}
.filters {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  align-items: end;
}
.layout {
  display: grid;
  gap: 1rem;
  grid-template-columns: minmax(18rem, 1.4fr) minmax(14rem, 0.9fr);
}
@media (max-width: 900px) {
  .layout { grid-template-columns: 1fr; }
}
.map-head {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 0.85rem;
}
.map-head h2 { margin: 0; font-size: 1.05rem; word-break: break-all; }
.stage {
  position: relative;
  aspect-ratio: 3 / 4;
  background: #101010;
  border: 1px solid var(--app-border);
  border-radius: 12px;
  overflow: hidden;
}
.edge {
  position: absolute;
  left: 0.5rem;
  z-index: 1;
  font-size: 0.7rem;
  color: var(--app-text-muted);
}
.edge.top { top: 0.35rem; }
.edge.bottom { bottom: 0.35rem; }
.note { color: var(--app-text-muted); font-size: 0.85rem; }
.overlay {
  position: absolute;
  inset: 0;
  display: grid;
  gap: 2px;
}
.cell {
  background: #c5ddd2;
  min-height: 0;
}
.ghost {
  background: transparent;
  color: var(--app-text);
  border: 1px solid var(--app-border);
}
.side { display: grid; gap: 1rem; align-content: start; }
.scrolls, .paths, .plain {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.55rem;
}
.scrolls li, .paths li {
  display: grid;
  grid-template-columns: 3rem 1fr auto;
  gap: 0.5rem;
  align-items: center;
}
.paths li { grid-template-columns: 1fr auto; }
.bar {
  height: 0.45rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--app-bg) 80%, black);
  border: 1px solid var(--app-border);
  overflow: hidden;
}
.bar i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--app-accent-dim), var(--app-accent));
}
.linkish {
  background: transparent;
  border: 0;
  color: var(--app-text);
  text-align: left;
  padding: 0;
  cursor: pointer;
  font: inherit;
}
.muted { color: var(--app-text-muted); font-size: 0.85rem; }
.empty { color: var(--app-text-muted); }
.plain li { color: var(--app-text-muted); font-size: 0.9rem; }
</style>
