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
  const qs = computed(() => `from=${from.value}&to=${to.value}`);

  function setRange(nextFrom: string, nextTo: string) {
    router.replace({ query: { ...route.query, from: nextFrom, to: nextTo } });
  }

  /** A link that keeps the chosen range, so switching tabs does not reset it. */
  function linkTo(path: string) {
    const { from: f, to: t } = route.query;
    return typeof f === 'string' && typeof t === 'string' ? { path, query: { from: f, to: t } } : path;
  }

  return { from, to, qs, setRange, linkTo };
}
