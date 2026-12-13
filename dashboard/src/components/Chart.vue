<template>
  <div class="wrap">
    <svg class="chart" viewBox="0 0 640 200" role="img" :aria-label="title" @mouseleave="hover = null">
      <line :x1="plot.left" :y1="plot.top" :x2="plot.left" :y2="plot.bottom" stroke="#2c2c2c" />
      <line :x1="plot.left" :y1="plot.bottom" :x2="plot.right" :y2="plot.bottom" stroke="#2c2c2c" />
      <text :x="plot.left - 8" :y="plot.top + 4" text-anchor="end" fill="#a8a49a" font-size="11">{{ format(max) }}</text>
      <text :x="plot.left - 8" :y="plot.bottom" text-anchor="end" fill="#a8a49a" font-size="11">0</text>
      <text
        v-for="tick in xTicks"
        :key="tick.index"
        :x="tick.x"
        :y="plot.bottom + 18"
        text-anchor="middle"
        fill="#a8a49a"
        font-size="11"
      >{{ tick.label }}</text>
      <polygon v-if="area" :points="area" :fill="`url(#${grad})`" />
      <polyline v-if="line" fill="none" stroke="#c5ddd2" stroke-width="2.4" stroke-linejoin="round" :points="line" />
      <circle
        v-for="(point, index) in coords"
        :key="index"
        :cx="point.x"
        :cy="point.y"
        :r="hover === index ? 5 : 3.2"
        fill="#e8f2ec"
      />
      <rect
        v-for="(point, index) in coords"
        :key="`hit-${index}`"
        :x="point.hitX"
        :y="plot.top"
        :width="point.hitW"
        :height="plot.bottom - plot.top"
        fill="transparent"
        @mouseenter="hover = index"
      />
      <text v-if="!coords.length" x="48" y="100" fill="#a8a49a" font-size="13">No data in this range</text>
      <defs>
        <linearGradient :id="grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2f6b4f" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#2f6b4f" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
    <p v-if="active" class="tip" :style="{ left: `${active.left}%` }">
      <span>{{ active.label }}</span>
      <strong>{{ format(active.value) }}</strong>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

export interface ChartPoint {
  label: string;
  value: number;
}

const props = defineProps<{ points: ChartPoint[]; label?: string }>();
const title = computed(() => props.label || 'Chart');
const hover = ref<number | null>(null);
const grad = `chart-${Math.random().toString(36).slice(2, 8)}`;

const plot = { left: 44, right: 616, top: 16, bottom: 156 };

const max = computed(() => Math.max(...props.points.map((point) => point.value), 1));

const coords = computed(() => {
  const count = props.points.length;
  const width = plot.right - plot.left;
  return props.points.map((point, index) => {
    const x = count === 1 ? plot.left + width / 2 : plot.left + (index / (count - 1)) * width;
    const y = plot.bottom - (point.value / max.value) * (plot.bottom - plot.top - 8);
    const slot = count === 1 ? width : width / (count - 1);
    return {
      x,
      y,
      hitX: count === 1 ? plot.left : x - slot / 2,
      hitW: count === 1 ? width : slot,
      label: point.label,
      value: point.value,
    };
  });
});

const line = computed(() => coords.value.map((point) => `${point.x},${point.y}`).join(' '));
const area = computed(() => {
  if (coords.value.length === 0) return '';
  const first = coords.value[0]!;
  const last = coords.value[coords.value.length - 1]!;
  return `${first.x},${plot.bottom} ${line.value} ${last.x},${plot.bottom}`;
});

const xTicks = computed(() => {
  const count = coords.value.length;
  if (count === 0) return [];
  const indexes = count <= 8
    ? coords.value.map((_, index) => index)
    : [0, Math.floor(count / 2), count - 1];
  return indexes.map((index) => ({
    index,
    x: coords.value[index]!.x,
    label: coords.value[index]!.label,
  }));
});

const active = computed(() => {
  if (hover.value == null) return null;
  const point = coords.value[hover.value];
  if (!point) return null;
  return { ...point, left: (point.x / 640) * 100 };
});

function format(value: number) {
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
</script>

<style scoped>
.wrap {
  position: relative;
}
.chart {
  width: 100%;
  height: 200px;
  background: color-mix(in srgb, var(--app-bg) 55%, transparent);
  border: 1px solid var(--app-border);
  border-radius: 8px;
}
.tip {
  position: absolute;
  top: 8px;
  transform: translateX(-50%);
  display: grid;
  gap: 0.1rem;
  margin: 0;
  padding: 0.35rem 0.55rem;
  background: #1a1a1a;
  border: 1px solid #2c2c2c;
  border-radius: 6px;
  color: #f2f0eb;
  font-size: 0.8rem;
  pointer-events: none;
  white-space: nowrap;
}
.tip strong {
  font-family: var(--app-font-mono, ui-monospace, monospace);
  font-size: 0.95rem;
}
</style>
