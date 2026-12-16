<template>
  <section class="card">
    <h2>{{ title }}</h2>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="!loaded" class="hint" role="status">Loading…</p>
    <p v-else-if="note" class="hint">{{ note }}</p>
    <ul v-if="loaded && !error" class="rows">
      <li v-for="row in rows" :key="row.k">
        <button type="button" class="pick" :title="`Show only visitors where ${dim.replace('_', ' ')} is ${row.k}`" @click="setFilter(dim, row.k)">{{ row.k }}</button>
        <span class="num">{{ (row.pv || row.visitors || row.events || 0).toLocaleString() }}</span>
      </li>
      <li v-if="rows.length === 0" class="empty">Nothing in this range.</li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';

const props = defineProps<{ title: string; dim: string }>();
const route = useRoute();
const { qs, setFilter } = useRange();
const note = ref('');
const rows = ref<Array<{ k: string; pv: number; visitors: number; events: number }>>([]);
const error = ref('');
const loaded = ref(false);

async function load() {
  error.value = '';
  loaded.value = false;
  try {
    const body = await api<{ data: typeof rows.value; filter?: { partial: boolean; covered_from: string | null } }>(
      `/api/v1/sites/${route.params.siteId}/breakdown?dim=${props.dim}&${qs.value}`
    );
    rows.value = body.data || [];
    note.value = body.filter?.partial
      ? `Filtered counts start ${body.filter.covered_from ?? 'later than this range'}: only the last few days are kept per visitor.`
      : '';
  } catch (err) {
    rows.value = [];
    error.value = err instanceof ApiError ? err.message : 'Could not load this breakdown';
  } finally {
    loaded.value = true;
  }
}

onMounted(load);
watch([qs, () => props.dim, () => route.params.siteId], load);
</script>

<style scoped>
.rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
.rows li { display: flex; justify-content: space-between; gap: 1rem; }
.pick { all: unset; cursor: pointer; color: var(--app-link); text-align: left; overflow-wrap: anywhere; }
.pick:hover { text-decoration: underline; }
.num { font-family: var(--app-font-mono); }
.empty, .error { color: var(--app-text-muted); }
.error { color: var(--app-danger); }
</style>
