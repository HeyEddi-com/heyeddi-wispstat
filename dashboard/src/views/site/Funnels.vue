<template>
  <div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="toolbar">
      <button type="button" @click="adding = !adding">{{ adding ? 'Close' : 'New funnel' }}</button>
    </div>
    <p class="hint">A funnel counts people who hit your events in order. Steps are event names you already track. A campaign is a <code>utm_campaign</code> on a link, not a funnel.</p>
    <p v-if="!loaded" class="hint" role="status">Loading…</p>
    <p v-else-if="!funnels.length && !error" class="empty">No funnels yet.</p>
    <form v-if="adding" class="card" @submit.prevent="create">
      <h2>New funnel</h2>
      <p v-if="!eventNames.length" class="hint">No events in this range yet. Send an event, then come back. Steps are chosen from that list.</p>
      <label>Name <input v-model="name" required /></label>
      <label v-for="(_, index) in stepPicks" :key="index">
        Step {{ index + 1 }}
        <select v-model="stepPicks[index]" required>
          <option v-for="eventName in eventNames" :key="eventName" :value="eventName">{{ eventName }}</option>
        </select>
      </label>
      <button type="button" class="ghost" @click="addStep" :disabled="stepPicks.length >= 8 || !eventNames.length">Add step</button>
      <button type="submit" :disabled="stepPicks.length < 2">Save funnel</button>
    </form>
    <article v-for="funnel in funnels" :key="funnel.funnel_id" class="card">
      <h2>{{ funnel.name }}</h2>
      <ol>
        <li v-for="(step, index) in funnel.steps" :key="step">
          {{ step }} — {{ funnel.counts?.[index] ?? 0 }}
          <small v-if="index > 0 && funnel.counts?.[0]" class="rate">{{ Math.round(((funnel.counts?.[index] ?? 0) / funnel.counts[0]!) * 100) }}% of step 1</small>
        </li>
      </ol>
      <p v-if="funnel.partial" class="hint">
        <template v-if="funnel.covered_from">Counts start on {{ funnel.covered_from }}. Earlier days were not recorded for this funnel.</template>
        <template v-else>No data for this funnel in this range yet. Counts are kept per day once a day closes.</template>
      </p>
      <p v-if="funnel.truncated" class="hint">A very busy day was cut off at 20,000 events, so counts for it are low.</p>
      <p class="hint">Counts are visitor-days. A person who comes back on another day counts again.</p>
      <button type="button" @click="remove(funnel)">Delete</button>
    </article>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { useRange } from '../../lib/range';

interface Funnel {
  funnel_id: number;
  name: string;
  steps: string[];
  counts?: number[];
  covered_from?: string | null;
  partial?: boolean;
  truncated?: boolean;
}

const route = useRoute();
const { from, to } = useRange();
const funnels = ref<Funnel[]>([]);
const name = ref('');
const eventNames = ref<string[]>([]);
const stepPicks = ref<string[]>([]);
const error = ref('');
const loaded = ref(false);
const adding = ref(false);

async function load() {
  error.value = '';
  try {
    const body = await api<{ data: Funnel[] }>(
      `/api/v1/sites/${route.params.siteId}/funnels?from=${from.value}&to=${to.value}`
    );
    funnels.value = body.data || [];
    const events = await api<{ data: Array<{ k: string }> }>(
      `/api/v1/sites/${route.params.siteId}/breakdown?dim=event&from=${from.value}&to=${to.value}`
    );
    eventNames.value = (events.data || []).map((row) => row.k).filter(Boolean);
    if (stepPicks.value.length < 2 && eventNames.value.length) {
      stepPicks.value = eventNames.value.slice(0, 2);
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load funnels';
  } finally {
    loaded.value = true;
  }
}

function addStep() {
  const next = eventNames.value[0];
  if (next) stepPicks.value.push(next);
}

async function create() {
  error.value = '';
  try {
    await api(`/api/v1/sites/${route.params.siteId}/funnels`, {
      method: 'POST',
      body: JSON.stringify({
        name: name.value,
        steps: stepPicks.value.filter(Boolean),
      }),
    });
    name.value = '';
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save funnel';
  }
}

async function remove(funnel: Funnel) {
  if (!window.confirm(`Delete the funnel "${funnel.name}"? Its saved daily counts are removed too.`)) return;
  error.value = '';
  try {
    await api(`/api/v1/sites/${route.params.siteId}/funnels/${funnel.funnel_id}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not delete the funnel';
  }
}

onMounted(load);
watch([from, to], load);
</script>
