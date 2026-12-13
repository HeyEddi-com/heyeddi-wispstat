<template>
  <div class="card">
    <h2>Returning visitors</h2>
    <p class="lede">Counted only for people who accepted consented mode. Cookieless traffic cannot be joined across days.</p>
    <p v-if="error" class="error">{{ error }}</p>
    <dl v-else class="figures">
      <div>
        <dt>Consented visitors</dt>
        <dd>{{ report.visitors.toLocaleString() }}</dd>
      </div>
      <div>
        <dt>Came back</dt>
        <dd>{{ report.returning.toLocaleString() }}</dd>
      </div>
    </dl>
    <table v-if="report.cohorts.length">
      <thead><tr><th>First day</th><th>Visitors</th><th>Came back</th></tr></thead>
      <tbody>
        <tr v-for="row in report.cohorts" :key="row.first_day">
          <td>{{ row.first_day }}</td>
          <td>{{ row.visitors }}</td>
          <td>{{ row.returning }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';

const route = useRoute();
const error = ref('');
const report = ref({ visitors: 0, returning: 0, cohorts: [] as Array<{ first_day: string; visitors: number; returning: number }> });

onMounted(async () => {
  try {
    report.value = await api(`/api/v1/sites/${route.params.siteId}/retention`);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load retention';
  }
});
</script>

<style scoped>
.lede { color: var(--app-text-muted); max-width: 40rem; }
.figures { display: flex; gap: 2rem; margin: 0 0 1rem; }
.figures dt { margin: 0; font-size: 0.68rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--app-text-muted); }
.figures dd { margin: 0.15rem 0 0; font-family: var(--app-font-mono); font-size: 1.5rem; }
</style>
