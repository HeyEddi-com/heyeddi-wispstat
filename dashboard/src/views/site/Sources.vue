<template>
  <div>
    <div class="toolbar">
      <label>Level
        <select v-model="level">
          <option value="channel">Channel</option>
          <option value="source">Source</option>
          <option value="campaign">Campaign</option>
        </select>
      </label>
      <label>Goal
        <select v-model="goal">
          <option value="">All goals</option>
          <option v-for="item in goals" :key="item.goal_id" :value="String(item.goal_id)">{{ item.name }}</option>
        </select>
      </label>
    </div>
    <p class="hint">A campaign is the <code>utm_campaign</code> on a link someone clicked. You do not create campaigns here. A goal is a path or event you define on the Goals tab.</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="!loaded" class="hint" role="status">Loading…</p>
    <p v-else-if="!rows.length" class="empty">No sources in this range.</p>
    <div v-else class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways on narrow screens">
    <table>
      <thead>
        <tr><th>Channel</th><th>Source</th><th>Campaign</th><th>Visitors</th><th>Conv. rate</th><th>Revenue</th><th>Rev / visitor</th></tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in rows" :key="index">
          <td>{{ row.channel }}</td>
          <td>{{ row.source }}</td>
          <td>{{ row.campaign }}</td>
          <td>{{ row.visitors }}</td>
          <td>{{ rate(row.conv_rate) }}</td>
          <td>{{ money(row.value) }}</td>
          <td>{{ money(row.revenue_per_visitor) }}</td>
        </tr>
      </tbody>
    </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';

interface Row {
  channel: string;
  source: string;
  campaign: string;
  visitors: number;
  conv_rate: number;
  value: number;
  revenue_per_visitor: number;
}

const route = useRoute();
const { qs } = useRange();
const level = ref('channel');
const goal = ref('');
const goals = ref<Array<{ goal_id: number; name: string }>>([]);
const rows = ref<Row[]>([]);
const error = ref('');
const loaded = ref(false);
const currency = ref('USD');

function rate(value: number | undefined) {
  if (value == null || Number.isNaN(value)) return '—';
  return `${Math.round(value * 1000) / 10}%`;
}

function money(value: number | undefined) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.value }).format(value || 0);
}

async function load() {
  const id = route.params.siteId;
  error.value = '';
  const goalQs = goal.value ? `&goal=${goal.value}` : '';
  try {
    const body = await api<{ data: Row[]; currency?: string }>(`/api/v1/sites/${id}/sources?level=${level.value}&${qs.value}${goalQs}`);
    rows.value = body.data;
    currency.value = body.currency || 'USD';
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load sources';
  } finally {
    loaded.value = true;
  }
}

onMounted(async () => {
  try {
    const body = await api<{ data: Array<{ goal_id: number; name: string }> }>(`/api/v1/sites/${route.params.siteId}/goals`);
    goals.value = body.data || [];
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load goals';
  }
  await load();
});
watch([level, goal, qs], load);
</script>

<style scoped>
.empty { color: var(--app-text-muted); }
</style>
