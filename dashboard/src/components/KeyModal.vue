<template>
  <dialog ref="dialog" class="key-modal" aria-labelledby="key-modal-title" @close="$emit('close'); copied = false; failed = false">
    <h2 id="key-modal-title">{{ title }}</h2>
    <p class="hint">Copy it now. It is not shown again.</p>
    <code class="secret">{{ value }}</code>
    <p v-if="failed" class="hint" role="status">Copy was blocked. The key is selected: press Ctrl+C.</p>
    <div class="modal-actions">
      <button type="button" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</button>
      <button type="button" class="secondary" @click="dialog?.close()">Done</button>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ value: string; title?: string }>();
defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const copied = ref(false);
const failed = ref(false);

watch(() => props.value, (next) => {
  if (next && !dialog.value?.open) dialog.value?.showModal();
});

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value);
    copied.value = true;
  } catch {
    // The clipboard can be blocked (for example on a page without HTTPS). Select the key so Ctrl+C works.
    const node = dialog.value?.querySelector('.secret');
    if (node) window.getSelection()?.selectAllChildren(node);
    failed.value = true;
  }
}
</script>

<style scoped>
.secret { display: block; margin: 0.75rem 0; padding: 0.75rem; overflow-wrap: anywhere; border: 1px solid var(--app-border); border-radius: 8px; user-select: all; }
.key-modal { max-width: min(32rem, calc(100vw - 2rem)); padding: 1.5rem; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); color: inherit; }
.key-modal::backdrop { background: rgb(0 0 0 / 0.6); }
.modal-actions { display: flex; gap: 0.75rem; justify-content: flex-end; }
</style>
