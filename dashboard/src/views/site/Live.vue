<template>
  <section class="card">
    <h2>Last hour</h2>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="!loaded" class="hint" role="status">Loading…</p>
    <Chart v-else :points="series" label="Pageviews, five-minute buckets" />
    <dl v-if="!error && loaded" class="figures">
      <div>
        <dt>Pageviews</dt>
        <dd>{{ data.pageviews.toLocaleString() }}</dd>
      </div>
      <div>
        <dt>Events</dt>
        <dd>{{ data.events.toLocaleString() }}</dd>
      </div>
    </dl>
    <ul v-if="data.paths.length" class="paths">
      <li v-for="row in data.paths" :key="row.path">
        <span>{{ row.path }}</span>
        <span class="num">{{ row.pv.toLocaleString() }}</span>
      </li>
    </ul>
    <p v-else-if="loaded && !error && !data.pageviews" class="empty">No hits in the last hour.</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import Chart from '../../components/Chart.vue';
import { ApiError, api } from '../../lib/api';

const route = useRoute();
const error = ref('');
const loaded = ref(false);
const data = ref<{ pageviews: number; events: number; paths: Array<{ path: string; pv: number }>; series?: Array<{ t: number; value: number }> }>({
  pageviews: 0,
  events: 0,
  paths: [],
  series: [],
});
const series = computed(() => (data.value.series || []).map((point) => ({
  label: new Date(point.t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  value: point.value,
})));

onMounted(async () => {
  try {
    const body = await api<{ data: typeof data.value }>(`/api/v1/sites/${route.params.siteId}/live`);
    data.value = body.data;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load live view';
  } finally {
    loaded.value = true;
  }
});
</script>

<style scoped>
.figures { display: flex; gap: 2rem; margin: 0 0 1rem; }
.figures dt { margin: 0; font-size: 0.68rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--app-text-muted); }
.figures dd { margin: 0.15rem 0 0; font-family: var(--app-font-mono); font-size: 1.5rem; }
.paths { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
.paths li { display: flex; justify-content: space-between; gap: 1rem; }
.num { font-family: var(--app-font-mono); }
.empty { color: var(--app-text-muted); }
</style>
