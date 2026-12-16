<template>
  <nav v-if="siblings.length > 1" class="dims" aria-label="Breakdown">
    <router-link v-for="item in siblings" :key="item.dim" :to="linkTo(`/sites/${siteId}/breakdown/${item.dim}`)" :aria-current="item.dim === dim ? 'page' : undefined">{{ item.label }}</router-link>
  </nav>
  <BreakdownList :title="title" :dim="dim" />
  <EventProperties v-if="dim === 'event'" />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import EventProperties from '../../components/EventProperties.vue';
import { useRange } from '../../lib/range';
import BreakdownList from './BreakdownList.vue';

const route = useRoute();
const { linkTo } = useRange();
const siteId = computed(() => String(route.params.siteId));
const dim = computed(() => String(route.params.dim || 'path'));
const titles: Record<string, string> = {
  path: 'Pages',
  entry: 'Entry pages',
  ref_host: 'Referrers',
  country: 'Countries',
  lang: 'Languages',
  device: 'Devices',
  browser: 'Browsers',
  os: 'Operating systems',
  event: 'Events',
};
const title = computed(() => titles[dim.value] || dim.value);
// Breakdowns that belong together share one row of tabs.
const families = [['path', 'entry', 'ref_host'], ['country', 'lang', 'device', 'browser', 'os'], ['event']];
const siblings = computed(() => (families.find((family) => family.includes(dim.value)) || [dim.value]).map((d) => ({ dim: d, label: titles[d] || d })));
</script>

<style scoped>
.dims { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0 0 0.75rem; }
.dims a { padding: 0.3rem 0.75rem; border: 1px solid var(--app-border); border-radius: 999px; color: var(--app-text-muted); }
.dims a[aria-current='page'] { color: var(--app-accent-ink); background: var(--app-accent); border-color: var(--app-accent); }
</style>
