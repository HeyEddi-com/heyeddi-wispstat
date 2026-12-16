<template>
  <div class="claim">
    <form v-if="email" class="card panel" @submit.prevent="submit">
      <p class="kicker">You were invited</p>
      <h1>Choose a password</h1>
      <p class="hint">This sets the password for {{ email }}.</p>
      <label>Password (12 characters or more) <input v-model="password" type="password" minlength="12" autocomplete="new-password" required /></label>
      <p v-if="error" class="error box">{{ error }}</p>
      <button type="submit" :disabled="loading">{{ loading ? 'Saving…' : 'Set password and sign in' }}</button>
    </form>
    <div v-else class="card panel">
      <h1>Invite not valid</h1>
      <p v-if="checked" class="error box">This invite link is not valid or has expired. Ask the site owner for a new one.</p>
      <p v-else class="hint">Checking the link…</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, api } from '../lib/api';
import { setAuthed } from '../lib/session';

const route = useRoute();
const router = useRouter();
const token = String(route.params.token || '');
const email = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);
const checked = ref(false);

onMounted(async () => {
  try {
    const body = await api<{ email: string }>(`/auth/invite/${encodeURIComponent(token)}`);
    email.value = body.email;
  } catch {
    email.value = '';
  } finally {
    checked.value = true;
  }
});

async function submit() {
  loading.value = true;
  error.value = '';
  try {
    await api('/auth/invite', { method: 'POST', body: JSON.stringify({ token, password: password.value }) });
    setAuthed(true);
    router.push('/');
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save the password';
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.claim { display: flex; align-items: center; justify-content: center; min-height: 70vh; }
.panel { width: 100%; max-width: 24rem; }
.kicker { margin: 0 0 0.5rem; font-size: 0.72rem; letter-spacing: 0.16em; text-transform: uppercase; color: var(--app-accent); }
h1 { margin: 0 0 1rem; }
.hint { color: var(--app-text-muted); margin: 0 0 0.75rem; }
button { width: 100%; margin-top: 0.75rem; }
.box { padding: 0.65rem 0.75rem; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--app-danger) 40%, var(--app-border)); background: color-mix(in srgb, var(--app-danger) 12%, transparent); }
</style>
