import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

/** Calendar date in the viewer's local zone, so "today" is not the UTC date. */
function iso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function useRange() {
  const route = useRoute();
  const router = useRouter();
  const to = computed(() => (typeof route.query.to === 'string' ? route.query.to : iso(new Date())));
  const from = computed(() => {
    if (typeof route.query.from === 'string') return route.query.from;
    const end = new Date(`${to.value}T00:00:00`);
    end.setDate(end.getDate() - 6);
    return iso(end);
  });
  /** One value to limit the reports to, as `dim:value` (for example `country:US`). */
  const filter = computed(() => (typeof route.query.filter === 'string' ? route.query.filter : ''));
  const filterQs = computed(() => (filter.value ? `&filter=${encodeURIComponent(filter.value)}` : ''));
  const qs = computed(() => `from=${from.value}&to=${to.value}${filterQs.value}`);

  function setFilter(dim: string, value: string) {
    router.push({ query: { ...route.query, filter: `${dim}:${value}` } });
  }

  function clearFilter() {
    const rest = { ...route.query };
    delete rest.filter;
    router.push({ query: rest });
  }

  function setRange(nextFrom: string, nextTo: string) {
    router.replace({ query: { ...route.query, from: nextFrom, to: nextTo } });
  }

  /** A link that keeps the chosen range, so switching tabs does not reset it. */
  function linkTo(path: string) {
    const { from: f, to: t } = route.query;
    const query: Record<string, string> = {};
    if (typeof f === 'string' && typeof t === 'string') { query.from = f; query.to = t; }
    if (filter.value) query.filter = filter.value;
    return Object.keys(query).length ? { path, query } : path;
  }

  return { from, to, qs, filter, setFilter, clearFilter, setRange, linkTo };
}
