<template>
  <div class="account">
    <div class="toolbar hero">
      <div>
        <p class="kicker">Account</p>
        <h1>API keys</h1>
      </div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="revealed" class="ok" role="status">
      Copy this key now. It is not shown again.
      <code class="secret">{{ revealed }}</code>
      <button type="button" class="secondary" @click="copy(revealed)">Copy</button>
    </p>

    <form class="card" @submit.prevent="create">
      <h2>Account keys</h2>
      <p class="hint">
        An account key works like you signed in as owner, for a script or another server. With it you can add sites,
        read numbers for every site, and make share links to put in an iframe on another page.
        Keep it on a server. Anyone who has it can read and change every site here.
      </p>
      <label>Label <input v-model="label" maxlength="100" placeholder="For example: my platform" /></label>
      <button type="submit" :disabled="busy">Create key</button>
      <p v-if="!loaded && !error" class="hint" role="status">Loading…</p>
      <ul v-else-if="keys.length" class="keys">
        <li v-for="key in keys" :key="key.key_id">
          <span>{{ key.label || key.key_id }}<small v-if="key.last_used_day"> · last used {{ key.last_used_day }}</small><small v-else> · never used</small></span>
          <button v-if="!key.revoked_at" type="button" class="secondary" @click="revoke(key.key_id)">Revoke</button>
          <small v-else>Revoked</small>
        </li>
      </ul>
      <p v-else class="muted">No account keys yet.</p>
    </form>

    <section class="card">
      <h2>How to use a key</h2>
      <p class="hint">Send the key in the <code>x-ws-service</code> header. Add <code>x-ws-csrf: 1</code> on POST, PATCH, PUT and DELETE.</p>
      <h3>Add a site</h3>
      <pre>{{ addSite }}</pre>
      <h3>Read numbers</h3>
      <pre>{{ readNumbers }}</pre>
      <h3>Get an iframe for a site</h3>
      <pre>{{ makeShare }}</pre>
      <p class="hint">The reply holds <code>key</code>. The iframe address is <code>{{ origin }}/embed/&lt;site_id&gt;?key=&lt;that key&gt;</code>. It shows visitors, pageviews and revenue only, and the key stays valid until you revoke it from the site's Settings.</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ApiError, api } from '../lib/api';

interface KeyRow { key_id: string; label: string | null; last_used_day: string | null; revoked_at: number | null }

const keys = ref<KeyRow[]>([]);
const label = ref('');
const revealed = ref('');
const error = ref('');
const busy = ref(false);
const loaded = ref(false);
const origin = location.origin;

const addSite = computed(() => `curl -X POST ${origin}/api/v1/sites \\
  -H "x-ws-service: $KEY" -H "x-ws-csrf: 1" -H "content-type: application/json" \\
  -d '{"name":"Example","domain":"example.com"}'`);
const readNumbers = computed(() => `curl ${origin}/api/v1/overview -H "x-ws-service: $KEY"
curl "${origin}/api/v1/sites/<site_id>/summary?from=2026-12-01&to=2026-12-07" -H "x-ws-service: $KEY"`);
const makeShare = computed(() => `curl -X POST ${origin}/api/v1/sites/<site_id>/api-keys \\
  -H "x-ws-service: $KEY" -H "x-ws-csrf: 1" -H "content-type: application/json" \\
  -d '{"kind":"share","label":"my page"}'`);

async function load() {
  try {
    keys.value = (await api<{ data: KeyRow[] }>('/api/v1/account/keys')).data;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load keys';
  } finally {
    loaded.value = true;
  }
}

async function create() {
  busy.value = true;
  error.value = '';
  try {
    const made = await api<{ key: string }>('/api/v1/account/keys', { method: 'POST', body: JSON.stringify({ label: label.value }) });
    revealed.value = made.key;
    label.value = '';
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not create the key';
  } finally {
    busy.value = false;
  }
}

async function revoke(id: string) {
  if (!window.confirm('Revoke this key? Anything using it stops working.')) return;
  error.value = '';
  try {
    await api(`/api/v1/account/keys/${id}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not revoke the key';
  }
}

async function copy(text: string) {
  await navigator.clipboard.writeText(text);
}

onMounted(load);
</script>

<style scoped>
.keys { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.5rem; }
.keys li { display: flex; justify-content: space-between; gap: 1rem; align-items: center; }
.secret { display: block; margin: 0.5rem 0; overflow-wrap: anywhere; }
pre { overflow-x: auto; }
</style>
