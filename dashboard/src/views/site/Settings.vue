<template>
  <div>
    <p v-if="error" class="error">{{ error }}</p>
    <KeyModal :value="revealed" title="Your new key" @close="revealed = ''" />
    <form v-if="site" class="card" @submit.prevent="save">
      <h2>Site</h2>
      <p>Site ID: {{ site.site_id }}</p>
      <pre>{{ snippet }}</pre>
      <label>Name <input v-model="site.name" /></label>
      <label>Slug <input v-model="site.slug" /></label>
      <label>
        Timezone
        <select v-model="site.tz">
          <option v-for="zone in zones" :key="zone" :value="zone">{{ zone }}</option>
        </select>
      </label>
      <label>Currency <input v-model="site.currency" maxlength="3" /></label>
      <label>Reporting currency <input v-model="site.reporting_currency" maxlength="3" /></label>
      <label><input v-model="site.digest_enabled" type="checkbox" /> Weekly Slack digest</label>
      <label>
        Digest webhook
        <input v-model="digestWebhook" type="url" autocomplete="off" :placeholder="site.digest_webhook_set ? 'Saved. Type a new URL to replace it.' : 'https://hooks.slack.com/... (empty uses the account-wide secret)'" />
      </label>
      <label v-if="site.digest_webhook_set"><input v-model="clearWebhook" type="checkbox" /> Remove the saved webhook</label>
      <label>
        Domain
        <input v-model="domainText" placeholder="example.com" required pattern="^[A-Za-z0-9.-]+$" />
      </label>
      <p class="hint">One root. Measures that host and every subdomain under it.</p>
      <label><input v-model="site.honor_dnt" type="checkbox" /> Honor DNT and Global Privacy Control</label>
      <label><input v-model="site.ingest_paused" type="checkbox" /> Pause ingest</label>
      <label><input v-model="site.sessions_enabled" type="checkbox" /> Approximate sessions</label>
      <p class="hint">Agent access: create a read API key and point the Wispstat MCP at this Worker (see <code>mcp/README.md</code>).</p>
      <label><input v-model="site.upgrade_direct" type="checkbox" /> Upgrade a Direct first touch when a later visit has a source</label>
      <label><input v-model="site.consent_mode" type="checkbox" /> Consented mode (requires your own banner + ws-consent.js)</label>
      <p v-if="site.consent_mode" class="hint">Consented mode stores a first-party ID. Use ws-consent.js and obtain legal consent first.</p>
      <button type="submit">Save settings</button>
    </form>
    <form class="card" @submit.prevent="saveProps">
      <h2>Event properties (max 3)</h2>
      <p>Low-cardinality tags only. Never declare free-text fields.</p>
      <textarea v-model="propsJson" rows="6" placeholder='[{"key":"role","allowed":["founder","developer","other"]}]'></textarea>
      <button type="submit">Save property defs</button>
    </form>
    <section class="card share">
      <h2>Share with a client</h2>
      <p class="hint">Creates a link they can open or iframe. It shows visitors, pageviews and revenue only. Links stay listed here until you revoke them.</p>
      <label>Label <input v-model="shareLabel" placeholder="Acme client" /></label>
      <button type="button" @click="createShareLink" :disabled="sharing">
        {{ sharing ? 'Creating…' : 'Create share link' }}
      </button>
      <ul v-if="shareLinks.length" class="share-list">
        <li v-for="link in shareLinks" :key="link.key_id">
          <p><strong>{{ link.label || link.key_id }}</strong></p>
          <p class="ok">{{ shareUrl(link) }}</p>
          <pre class="ok">{{ shareIframe(link) }}</pre>
          <button type="button" class="secondary" @click="copy(shareUrl(link))">Copy link</button>
          <button type="button" class="secondary" @click="copy(shareIframe(link))">Copy iframe</button>
          <button type="button" @click="revoke(link.key_id)">Revoke</button>
        </li>
      </ul>
      <p v-else class="muted">No share links yet.</p>
    </section>

    <form id="api-keys" class="card" @submit.prevent="createKey">
      <h2>API keys</h2>
      <p class="hint">A read key lets an agent or script read this site (for the MCP, see mcp/README.md). A server key sends server events. The key is shown once, when you create it.</p>
      <label>Label <input v-model="keyLabel" /></label>
      <label>Kind
        <select v-model="keyKind"><option value="read">read</option><option value="server">server (S2S)</option></select>
      </label>
      <label>Origins (optional; empty = any) <input v-model="keyOrigins" placeholder="https://client.com" /></label>
      <button type="submit">Create key</button>
      <ul>
        <li v-for="key in otherKeys" :key="key.key_id">
          {{ key.label || key.key_id }} ({{ key.kind }})
          <button type="button" @click="revoke(key.key_id)" :disabled="!!key.revoked_at">Revoke</button>
        </li>
      </ul>
    </form>
    <form class="card" @submit.prevent="addMember">
      <h2>Members</h2>
      <p class="hint">Add someone by email. If they have no account yet you get a link that lets them choose a password. It works once and expires in 7 days. No email is sent, so share the link yourself. A viewer can read this site. An owner can also change it.</p>
      <ul v-if="members.length" class="members">
        <li v-for="row in members" :key="row.email">
          <span>{{ row.email }} <small v-if="row.pending">(invite not used yet)</small></span>
          <span class="member-actions">
            <select :value="row.role" :aria-label="`Role for ${row.email}`" @change="setRole(row.email, ($event.target as HTMLSelectElement).value)">
              <option value="viewer">Viewer</option><option value="owner">Owner</option>
            </select>
            <button v-if="row.pending" type="button" class="linkish" @click="setRole(row.email, row.role)">New link</button>
            <button type="button" class="linkish" @click="removeMember(row.email)">Remove</button>
          </span>
        </li>
      </ul>
      <p v-else class="hint">Nobody else has access.</p>
      <label>Email <input v-model="memberEmail" type="email" autocomplete="off" /></label>
      <label>Role
        <select v-model="memberRole"><option value="viewer">Viewer</option><option value="owner">Owner</option></select>
      </label>
      <button type="submit">Add member</button>
      <p v-if="inviteLink" class="share-out">Invite link for {{ inviteFor }}: <code>{{ inviteLink }}</code></p>
    </form>
    <form v-if="site" class="card danger" @submit.prevent="removeSite">
      <h2>Delete this site</h2>
      <p class="hint">Removes the site, its keys, goals, reports and raw events. This cannot be undone. Type <strong>{{ domainText }}</strong> to confirm.</p>
      <label>Domain <input v-model="deleteConfirm" autocomplete="off" :placeholder="domainText" /></label>
      <button type="submit" :disabled="deleteConfirm.trim().toLowerCase() !== domainText.toLowerCase()">Delete site</button>
    </form>
  </div>
</template>

<script setup lang="ts">
import KeyModal from '../../components/KeyModal.vue';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, api } from '../../lib/api';
import { timezoneOptions } from '../../lib/timezones';

interface SiteRow {
  site_id: string;
  slug: string | null;
  name: string;
  tz: string;
  currency: string;
  reporting_currency: string;
  digest_enabled: boolean;
  digest_webhook_set?: boolean;
  domains: string[];
  honor_dnt: boolean;
  ingest_paused: boolean;
  sessions_enabled: boolean;
  upgrade_direct: boolean;
  consent_mode: boolean;
}

const route = useRoute();
const router = useRouter();
const deleteConfirm = ref('');
const site = ref<SiteRow | null>(null);
const domainText = ref('');
const digestWebhook = ref('');
const clearWebhook = ref(false);
const zones = ref(timezoneOptions());
const error = ref('');
interface KeyRow {
  key_id: string;
  kind: string;
  label: string | null;
  scopes: string[];
  share_key: string | null;
  revoked_at: number | null;
}
const keys = ref<KeyRow[]>([]);
const shareLinks = computed(() => keys.value.filter((key) => key.share_key && !key.revoked_at));
const otherKeys = computed(() => keys.value.filter((key) => !key.share_key));
const keyLabel = ref('');
const keyKind = ref<'read' | 'server'>('read');
const keyOrigins = ref('');
const revealed = ref('');
const shareLabel = ref('Client share');
const sharing = ref(false);
const members = ref<Array<{ email: string; role: string; pending: boolean }>>([]);
const inviteLink = ref('');
const inviteFor = ref('');
const memberEmail = ref('');
const memberRole = ref('viewer');
const propsJson = ref('[]');
const snippet = computed(() => {
  if (!site.value) return '';
  const file = site.value.consent_mode ? 'ws-consent.js' : 'ws.js';
  return `<script defer src="${location.origin}/${file}" data-site="${site.value.site_id}"><` + '/script>';
});

async function load() {
  const id = route.params.siteId;
  const [sites, keyBody, propsBody] = await Promise.all([
    api<{ data: SiteRow[] }>('/api/v1/sites'),
    api<{ data: typeof keys.value }>(`/api/v1/sites/${id}/api-keys`),
    api<{ data: Array<{ key: string; allowed: string[] }> }>(`/api/v1/sites/${id}/props`),
  ]);
  site.value = sites.data.find((row) => row.site_id === id) || null;
  domainText.value = site.value?.domains[0] || '';
  zones.value = timezoneOptions(site.value?.tz);
  keys.value = keyBody.data;
  await loadMembers().catch(() => { members.value = []; });
  propsJson.value = JSON.stringify(propsBody.data.map(({ key, allowed }) => ({ key, allowed })), null, 2);
}

async function save() {
  if (!site.value) return;
  error.value = '';
  try {
    await api(`/api/v1/sites/${site.value.site_id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: site.value.name,
        slug: site.value.slug || null,
        tz: site.value.tz,
        currency: site.value.currency,
        reporting_currency: site.value.reporting_currency,
        digest_enabled: site.value.digest_enabled,
        ...(clearWebhook.value ? { digest_webhook: '' } : digestWebhook.value.trim() ? { digest_webhook: digestWebhook.value.trim() } : {}),
        domain: domainText.value.trim(),
        honor_dnt: site.value.honor_dnt,
        ingest_paused: site.value.ingest_paused,
        sessions_enabled: site.value.sessions_enabled,
        upgrade_direct: site.value.upgrade_direct,
        consent_mode: site.value.consent_mode,
      }),
    });
    digestWebhook.value = '';
    clearWebhook.value = false;
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save';
  }
}

async function removeSite() {
  if (!site.value) return;
  error.value = '';
  try {
    await api(`/api/v1/sites/${site.value.site_id}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirm: deleteConfirm.value.trim() }),
    });
    await router.push('/');
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not delete the site';
  }
}

async function saveProps() {
  error.value = '';
  try {
    const defs = JSON.parse(propsJson.value) as Array<{ key: string; allowed: string[] }>;
    await api(`/api/v1/sites/${route.params.siteId}/props`, {
      method: 'PUT',
      body: JSON.stringify({ defs }),
    });
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save properties';
  }
}

async function createKey() {
  revealed.value = '';
  const created = await api<{ key: string }>(`/api/v1/sites/${route.params.siteId}/api-keys`, {
    method: 'POST',
    body: JSON.stringify({
      label: keyLabel.value,
      kind: keyKind.value,
      allowed_origins: keyOrigins.value.split(',').map((origin) => origin.trim()).filter(Boolean),
    }),
  });
  revealed.value = created.key;
  await load();
}

async function createShareLink() {
  error.value = '';
  sharing.value = true;
  revealed.value = '';
  try {
    await api(`/api/v1/sites/${route.params.siteId}/api-keys`, {
      method: 'POST',
      body: JSON.stringify({
        label: shareLabel.value || 'Client share',
        kind: 'share',
        allowed_origins: [],
      }),
    });
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not create share link';
  } finally {
    sharing.value = false;
  }
}

function shareUrl(link: KeyRow): string {
  return `${location.origin}/embed/${String(route.params.siteId)}?key=${encodeURIComponent(link.share_key || '')}`;
}

function shareIframe(link: KeyRow): string {
  return `<iframe src="${shareUrl(link)}" title="Wispstat" width="100%" height="220" style="border:0;border-radius:12px;overflow:hidden" loading="lazy"></iframe>`;
}

async function copy(text: string) {
  await navigator.clipboard.writeText(text);
}

async function revoke(id: string) {
  await api(`/api/v1/sites/${route.params.siteId}/api-keys/${id}`, { method: 'DELETE' });
  await load();
}

async function loadMembers() {
  const body = await api<{ data: Array<{ email: string; role: string; pending: boolean }> }>(`/api/v1/sites/${route.params.siteId}/members`);
  members.value = body.data;
}

async function putMember(email: string, payload: Record<string, unknown>) {
  error.value = '';
  try {
    const result = await api<{ invite?: { url: string } }>(`/api/v1/sites/${route.params.siteId}/members`, {
      method: 'PUT',
      body: JSON.stringify({ email, ...payload }),
    });
    inviteLink.value = result.invite?.url || '';
    inviteFor.value = result.invite ? email : '';
    await loadMembers();
    return true;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save member';
    return false;
  }
}

async function addMember() {
  if (await putMember(memberEmail.value, { role: memberRole.value })) memberEmail.value = '';
}

function setRole(email: string, role: string) {
  return putMember(email, { role });
}

function removeMember(email: string) {
  return putMember(email, { remove: true });
}

onMounted(load);
</script>

<style scoped>
.members { list-style: none; padding: 0; margin: 0 0 1rem; display: grid; gap: 0.5rem; }
.members li { display: flex; justify-content: space-between; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
.linkish { background: transparent; border: 0; color: var(--app-accent); padding: 0; cursor: pointer; text-decoration: underline; }
.member-actions { display: flex; gap: 0.5rem; align-items: center; }
.danger { border-color: var(--app-danger); }
.danger h2 { color: var(--app-danger); }
.hint {
  color: var(--app-text-muted);
  margin: 0 0 0.75rem;
}
.share-out {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--app-border);
}
.share-out pre {
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0.35rem 0 0.75rem;
}
button.secondary {
  background: transparent;
  color: var(--app-link);
  border: 1px solid var(--app-border);
}
</style>
