<template>
  <section v-if="rows.length" class="card props">
    <h2>Event properties</h2>
    <p class="hint">Values sent with each event, for the property keys set in Settings. Visitors are summed per day.</p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Event</th><th>Property</th><th>Value</th><th>Visitors</th><th>Value total</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="`${row.event}/${row.key}/${row.value}`">
            <td>{{ row.event }}</td>
            <td>{{ row.key }}</td>
            <td>{{ row.value }}</td>
            <td>{{ row.visitors.toLocaleString() }}</td>
            <td>{{ row.value_total ? row.value_total.toLocaleString() : '-' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../lib/api';
import { useRange } from '../lib/range';

interface Row { event: string; key: string; value: string; visitors: number; value_total: number }

const route = useRoute();
const { qs } = useRange();
const rows = ref<Row[]>([]);

async function load() {
  try {
    const res = await api<{ data: Row[] }>(`/api/v1/sites/${route.params.siteId}/properties?${qs.value}`);
    rows.value = res.data || [];
  } catch {
    rows.value = [];
  }
}

onMounted(load);
watch([qs, () => route.params.siteId], load);
</script>

<style scoped>
.props { margin-top: 1rem; }
.hint { color: var(--app-text-muted); }
.table-wrap { overflow-x: auto; }
</style>
