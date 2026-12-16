<template>
  <div class="app">
    <header v-if="claimed && !isEmbed" class="shell-header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true" />
        <div>
          <p class="brand-kicker">HeyEddi</p>
          <h1>Wispstat</h1>
        </div>
      </div>
      <nav>
        <router-link to="/">Overview</router-link>
        <router-link v-if="authed" to="/account">API keys</router-link>
        <router-link to="/docs">Docs</router-link>
        <router-link v-if="!authed" to="/login">Sign in</router-link>
        <button v-else type="button" class="link" @click="logout">Sign out</button>
      </nav>
    </header>

    <main>
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api } from './lib/api';
import { authed, claimed, loadConfig, refreshAuth, setAuthed } from './lib/session';

const route = useRoute();
const isEmbed = computed(() => route.path.startsWith('/embed'));

onMounted(async () => {
  await loadConfig().catch(() => undefined);
  if (claimed.value && !isEmbed.value) await refreshAuth();
});

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    // Still clear client state and bounce even if the network call fails.
  }
  setAuthed(false);
  // Full navigation so the cleared Set-Cookie is applied and SPA state is wiped.
  window.location.assign('/login');
}
</script>

<style>
@import "./assets/design-tokens.css";

.app {
  min-height: 100vh;
  position: relative;
}

.shell-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  padding: 1.1rem 1.75rem;
  border-bottom: 1px solid var(--app-border);
  background: color-mix(in srgb, var(--app-surface) 88%, transparent);
  backdrop-filter: blur(12px);
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.85rem;
}

.brand-mark {
  width: 4px;
  height: 2.2rem;
  background: var(--app-accent);
}

.brand-kicker {
  margin: 0;
  font-size: 0.7rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--app-text-muted);
}

.shell-header h1 {
  margin: 0;
  font-size: 1.35rem;
}

nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 1.1rem;
}

nav a {
  color: var(--app-text-muted);
  font-size: 0.95rem;
}

nav a.router-link-exact-active {
  color: var(--app-accent-ink);
}

main {
  max-width: 1120px;
  margin: 0 auto;
  padding: 1.75rem 1.5rem 3rem;
}

@media (max-width: 640px) {
  .shell-header {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
