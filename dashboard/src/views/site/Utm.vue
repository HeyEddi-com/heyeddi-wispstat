<template>
  <div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p class="hint">
      These rows are the UTM values already on incoming links. Add <code>utm_source</code>, <code>utm_medium</code>, <code>utm_campaign</code>, <code>utm_content</code>, and <code>utm_term</code> to a URL and they show up here. A goal is not a campaign.
    </p>
    <div class="toolbar">
      <button type="button" @click="open = true">Generate a link</button>
    </div>
    <p v-if="!loaded && !error" class="hint" role="status">Loading…</p>
    <p v-else-if="!rows.length && !error" class="empty">No UTM values in this range.</p>
    <div v-else class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways on narrow screens">
    <table>
      <thead>
        <tr><th>Source</th><th>Medium</th><th>Campaign</th><th>Content</th><th>Term</th><th>Visitors</th><th>Pageviews</th></tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in rows" :key="index">
          <td>{{ row.source || '—' }}</td>
          <td>{{ row.medium || '—' }}</td>
          <td>{{ row.campaign || '—' }}</td>
          <td>{{ row.content || '-' }}</td>
          <td>{{ row.term || '-' }}</td>
          <td>{{ row.visitors.toLocaleString() }}</td>
          <td>{{ row.pv.toLocaleString() }}</td>
        </tr>
      </tbody>
    </table>
    </div>

    <div v-if="open" class="modal" role="dialog" aria-modal="true" aria-labelledby="utm-gen">
      <form class="card" @submit.prevent="create">
        <h2 id="utm-gen">Generate a link</h2>
        <label>Label <input v-model="form.label" /></label>
        <label>Base URL <input v-model="form.base_url" type="url" required placeholder="https://example.com/pricing" /></label>
        <label>Source <input v-model="form.utm_source" /></label>
        <label>Medium <input v-model="form.utm_medium" /></label>
        <label>Campaign <input v-model="form.utm_campaign" /></label>
        <label>Content <input v-model="form.utm_content" /></label>
        <label>Term <input v-model="form.utm_term" /></label>
        <p v-if="made" class="ok">{{ made }}</p>
        <div class="actions">
          <button type="submit">Save link</button>
          <button type="button" class="ghost" @click="open = false">Close</button>
        </div>
        <ul>
          <li v-for="link in links" :key="link.id">
            <span>{{ link.label || link.full_url }}</span>
            <span class="muted">{{ link.visitors.toLocaleString() }} visitors</span>
            <button type="button" class="ghost" @click="copy(link.full_url)">Copy</button>
          </li>
        </ul>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';

interface Row {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
  visitors: number;
  pv: number;
}
interface Link {
  id: number;
  label: string | null;
  full_url: string;
  utm_campaign: string | null;
  utm_source: string | null;
  visitors: number;
  pv: number;
}

const route = useRoute();
const { qs } = useRange();
const rows = ref<Row[]>([]);
const links = ref<Link[]>([]);
const error = ref('');
const loaded = ref(false);
const open = ref(false);
const made = ref('');
const form = reactive({ label: '', base_url: '', utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '' });

async function load() {
  error.value = '';
  try {
    const [traffic, saved] = await Promise.all([
      api<{ data: Row[] }>(`/api/v1/sites/${route.params.siteId}/utm-args?${qs.value}`),
      api<{ data: Link[] }>(`/api/v1/sites/${route.params.siteId}/utm-links?${qs.value}`),
    ]);
    rows.value = traffic.data || [];
    links.value = saved.data || [];
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load UTM data';
  } finally {
    loaded.value = true;
  }
}

async function create() {
  error.value = '';
  try {
    const created = await api<{ full_url: string }>(`/api/v1/sites/${route.params.siteId}/utm-links`, {
      method: 'POST',
      body: JSON.stringify(form),
    });
    made.value = created.full_url;
    form.label = '';
    form.base_url = '';
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save link';
  }
}

async function copy(url: string) {
  await navigator.clipboard.writeText(url);
}

onMounted(load);
watch(qs, load);
</script>

<style scoped>
.hint, .empty, .muted { color: var(--app-text-muted); }
.modal {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: grid;
  place-items: center;
  padding: 1rem;
  z-index: 5;
}
.modal .card { width: min(36rem, 100%); max-height: 90vh; overflow: auto; }
.actions { display: flex; gap: 0.5rem; }
.ghost { background: transparent; color: var(--app-text); border: 1px solid var(--app-border); }
ul { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.5rem; }
li { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
</style>
