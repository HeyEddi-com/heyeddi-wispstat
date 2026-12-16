<template>
  <div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="toolbar">
      <button type="button" @click="adding = !adding">{{ adding ? 'Close' : 'New goal' }}</button>
    </div>
    <p class="hint">A goal counts visits that hit a path or an event name. It is not a campaign. Campaigns arrive on the URL as <code>utm_campaign</code> and show up under Sources and UTM.</p>
    <p v-if="!loaded" class="hint" role="status">Loading…</p>
    <p v-else-if="!goals.length" class="empty">No goals yet.</p>
    <div v-else class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways on narrow screens">
    <table>
      <thead><tr><th>Name</th><th>Kind</th><th>Match</th><th>Pattern</th><th></th></tr></thead>
      <tbody>
        <tr v-for="goal in goals" :key="goal.goal_id">
          <td>{{ goal.name }}</td>
          <td>{{ goal.kind }}</td>
          <td>{{ goal.match_type }}</td>
          <td>{{ goal.pattern }}</td>
          <td><button type="button" @click="remove(goal)">Delete</button></td>
        </tr>
      </tbody>
    </table>
    </div>
    <form v-if="adding" class="card" @submit.prevent="create">
      <h2>New goal</h2>
      <label>Name <input v-model="name" required /></label>
      <label>Kind
        <select v-model="kind"><option value="event">Event</option><option value="path">Path</option></select>
      </label>
      <label>Match
        <select v-model="matchType"><option value="exact">Exact</option><option value="prefix">Prefix</option></select>
      </label>
      <label>Pattern <input v-model="pattern" required /></label>
      <button type="submit">Save goal</button>
    </form>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, api } from '../../lib/api';

interface Goal {
  goal_id: number;
  name: string;
  kind: string;
  match_type: string;
  pattern: string;
}

const route = useRoute();
const goals = ref<Goal[]>([]);
const name = ref('');
const kind = ref('event');
const matchType = ref('exact');
const pattern = ref('');
const error = ref('');
const loaded = ref(false);
const adding = ref(false);

async function load() {
  try {
    const body = await api<{ data: Goal[] }>(`/api/v1/sites/${route.params.siteId}/goals`);
    goals.value = body.data || [];
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load goals';
  } finally {
    loaded.value = true;
  }
}

async function create() {
  error.value = '';
  try {
    await api(`/api/v1/sites/${route.params.siteId}/goals`, {
      method: 'POST',
      body: JSON.stringify({ name: name.value, kind: kind.value, match_type: matchType.value, pattern: pattern.value }),
    });
    name.value = '';
    pattern.value = '';
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save goal';
  }
}

async function remove(goal: Goal) {
  if (!window.confirm(`Delete the goal "${goal.name}"? Its past conversions stay in your reports.`)) return;
  error.value = '';
  try {
    await api(`/api/v1/sites/${route.params.siteId}/goals/${goal.goal_id}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not delete the goal';
  }
}

onMounted(load);
</script>
