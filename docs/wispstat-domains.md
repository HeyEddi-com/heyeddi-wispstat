# Wispstat domains (HeyEddi public demo)

**Date:** 2026-11-03  
**Note:** Self-hosters use their own Worker URL. This file documents the **HeyEddi-operated** demo hosts.

| Host | Role |
|------|------|
| `https://wispstat.heyeddi.com` | Marketing (Firebase Hosting, site `wispstat`) |
| `https://hey.heyeddi.com` | App, API, `/ws.js` (Cloudflare Worker custom domain, first-party for HeyEddi sites) |
| `https://heyeddi-wispstat.heyeddi.workers.dev` | Same Worker, kept so existing snippets keep working |

`heyeddi.com` DNS is on **Cloudflare** (nameservers `carter` and `heather`). The custom domain record is created by `wrangler deploy` from the `[[routes]]` block in `wrangler.toml`; `scripts/setup.mjs` removes that block for forks.

**Planned (2026-11-16):** move the whole zone to Cloudflare (free plan) so the Worker can serve the app and tracker from `heyeddi.com` hosts, first-party for HeyEddi sites. `heyeddi-infra/cloudflare-dns.tf` mirrors every record as DNS-only and is planned but not applied. Steps: apply the Cloudflare resources, check records with `dig`, set the nameservers at Namesilo, then remove the GCP zone. DNSSEC is off, so there's no DS record to clear. Tracked as backlog WS-37 and WS-38.

## Terraform (`heyeddi-infra`, workspace `default`)

`firebase-wispstat.tf` creates the Hosting site + custom domain + GCP `A`/`TXT` for `wispstat`.

```bash
cd heyeddi-infra
terraform workspace select default
terraform plan -out=wispstat-firebase.tfplan
terraform apply "wispstat-firebase.tfplan"
```

Terraform uses `provider.google-beta.firebase` with `user_project_override` + `billing_project = heyeddi-b7e3c`, and enables `firebasehosting.googleapis.com`, so no manual ADC quota-project step is needed.

**Project vs site:** Do **not** create a new Firebase/GCP project. Reuse `heyeddi-b7e3c` (already Firebase; hosts default + staging/ci). TF creates an *additional* Hosting site id `wispstat` via `projects.sites.create` (no console create, no import) unless the site already exists (`409`), then:

```bash
firebase hosting:sites:list --project heyeddi-b7e3c
# if wispstat is listed:
terraform import 'google_firebase_hosting_site.wispstat' projects/heyeddi-b7e3c/sites/wispstat
```

Set `enable_wispstat_cloudflare = false` in `terraform.tfvars` (no CF Pages/zone).

If a prior apply created the `wispstat` A record and failed on the Hosting site, re-plan/apply. The remaining adds are API (if needed), site, TXT, custom domain.

## Deploy marketing

Site `wispstat` is created by Terraform (`https://wispstat.web.app`). The marketing site has its own repo, `wispstat-marketing`, under `~/Projects/websites/heyeddi-b7e3c/`. Deploy only uploads content:

```bash
cd ~/Projects/websites/heyeddi-b7e3c/wispstat-marketing
npm run deploy   # sets GOOGLE_CLOUD_QUOTA_PROJECT=heyeddi-b7e3c for ADC
```

If CLI says “Failed to get Firebase project” without that env: either use `npm run deploy`, or `firebase login`, or `gcloud auth application-default set-quota-project heyeddi-b7e3c`.

## Tracker

```html
<script defer src="https://hey.heyeddi.com/ws.js" data-site="s_…"></script>
```
