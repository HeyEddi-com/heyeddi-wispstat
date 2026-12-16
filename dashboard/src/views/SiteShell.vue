<template>
  <div class="site-shell">
    <p class="back"><router-link to="/">← All sites</router-link></p>
    <nav class="subnav" aria-label="Site sections">
      <div v-for="group in groups" :key="group.label" class="nav-group" role="group" :aria-label="group.label">
        <span class="nav-label">{{ group.label }}</span>
        <router-link v-for="item in group.items" :key="item.to" :to="link(item.to)" :class="{ 'router-link-exact-active': isActive(item.to) }">{{ item.label }}</router-link>
      </div>
    </nav>
    <form class="toolbar range" @submit.prevent="apply">
      <label>From <input v-model="fromInput" type="date" /></label>
      <label>To <input v-model="toInput" type="date" /></label>
      <div class="apply-field">
        <span aria-hidden="true">Apply</span>
        <button type="submit">Apply</button>
      </div>
    </form>
    <p v-if="filter" class="filter-chip" role="status">
      <span>Showing only visitors where <strong>{{ filterLabel }}</strong>. Applies to Overview, Sources, Pages, Audience and Events.</span>
      <button type="button" @click="clearFilter">Clear filter</button>
    </p>
    <router-view />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useRange } from '../lib/range';

const route = useRoute();
const { from, to, setRange, linkTo, filter, clearFilter } = useRange();
const filterLabel = computed(() => {
  const cut = filter.value.indexOf(':');
  return `${filter.value.slice(0, cut).replace('_', ' ')} is ${filter.value.slice(cut + 1)}`;
});
const fromInput = ref(from.value);
const toInput = ref(to.value);

watch([from, to], () => {
  fromInput.value = from.value;
  toInput.value = to.value;
});

const groups = [
  { label: 'Reports', items: [
    { label: 'Overview', to: '' },
    { label: 'Live', to: 'live' },
    { label: 'Sources', to: 'sources' },
    { label: 'Pages', to: 'breakdown/path' },
    { label: 'Audience', to: 'breakdown/country' },
    { label: 'Events', to: 'breakdown/event' },
  ] },
  { label: 'Behavior', items: [
    { label: 'Visits', to: 'visits' },
    { label: 'Heatmaps', to: 'heatmaps' },
    { label: 'Goals', to: 'goals' },
    { label: 'Funnels', to: 'funnels' },
  ] },
  { label: 'Settings', items: [
    { label: 'UTM links', to: 'utm' },
    { label: 'Export', to: 'export' },
    { label: 'Settings', to: 'settings' },
  ] },
];

// The Pages, Audience and Events tabs each cover several breakdowns, so they stay lit on all of them.
const audience = ['country', 'lang', 'device', 'browser', 'os'];
const pages = ['path', 'entry', 'ref_host'];
function isActive(suffix: string) {
  const dim = String(route.params.dim || '');
  if (suffix === 'breakdown/country') return route.path.includes('/breakdown/') && audience.includes(dim);
  if (suffix === 'breakdown/path') return route.path.includes('/breakdown/') && pages.includes(dim);
  if (suffix === 'breakdown/event') return route.path.includes('/breakdown/') && dim === 'event';
  const base = `/sites/${route.params.siteId}`;
  return route.path === (suffix ? `${base}/${suffix}` : base);
}

function link(suffix: string) {
  const base = `/sites/${route.params.siteId}`;
  return linkTo(suffix ? `${base}/${suffix}` : base);
}

function apply() {
  setRange(fromInput.value, toInput.value);
}
</script>

<style scoped>
.filter-chip {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem;
  margin: 0 0 1rem; padding: 0.55rem 0.9rem;
  border: 1px solid var(--app-link); border-radius: 8px;
}
.nav-group { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }
.nav-label { font-size: 0.7rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--app-text-muted); margin-right: 0.25rem; }
.back {
  margin: 0 0 0.5rem;
}

.back a {
  color: var(--app-text-muted);
}

.range input {
  max-width: 11rem;
}
</style>
