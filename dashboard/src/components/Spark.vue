<template>
  <svg v-if="path" class="spark" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" :aria-label="label">
    <polyline :points="path" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ values: number[]; label: string }>();

const path = computed(() => {
  const values = props.values;
  if (!values || values.length < 2) return '';
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  return values
    .map((value, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(22 - ((value - min) / span) * 20).toFixed(2)}`)
    .join(' ');
});
</script>

<style scoped>
.spark {
  display: block;
  width: 100%;
  height: 1.5rem;
  color: var(--app-accent);
}
</style>
