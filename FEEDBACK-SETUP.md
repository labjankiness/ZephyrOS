# Feedback backend (Cloudflare Pages)

The landing page form posts to `/api/feedback` (`functions/api/feedback.js`). The Function files it on GitHub server-side, so visitors never see GitHub and the token never reaches the browser.

| Type on form | Goes to |
|---|---|
| Bug report | Issue, label `bug` |
| Improvement / feature idea | Issue, label `enhancement` |
| Solution / fix | Issue, label `solution` |
| General feedback | Discussion (if `DISCUSSIONS_ENABLED=true`), otherwise Issue, label `feedback` |

All issues also get the label `from-website`.

**Spam controls:** email is mandatory (format check, disposable-provider blocklist, domain must have MX/A records), Cloudflare Turnstile verified server-side, honeypot field, per-IP and per-email limit, Origin check, length caps, `@mentions` and `#123` refs neutralized. The email is **never** written to GitHub; it is stored privately in the `FEEDBACK_KV` namespace (1 year).

This checks the email *looks real and can receive mail*; it does not prove the submitter owns it. Proof of ownership needs a confirmation link sent by an email provider (e.g. Resend) — not included.

## Current state

Already created in Cloudflare: Pages project `zephyros` (https://zephyros-3v3.pages.dev), KV namespaces `zephyros-feedback` and `zephyros-rate` (bound in `wrangler.toml`), Turnstile widget `zephyros-feedback` (site key in `docs/index.html`; its secret is stored as the Pages secret `TURNSTILE_SECRET`).

Still to do (no local machine needed): the workflow `.github/workflows/deploy-pages.yml` deploys from GitHub. Add two repository secrets (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN` — token with Cloudflare Pages: Edit on your account
- `FEEDBACK_GITHUB_TOKEN` — fine-grained PAT, this repo only, Issues read/write

Then merge to `main` (it deploys on push to `main`), or run **Actions → Deploy site to Cloudflare Pages → Run workflow**. The Run workflow button only appears once the workflow file is on `main`.

## One-time setup (from scratch)

1. **GitHub token**: fine-grained PAT, *only* `labjankiness/ZephyrOS`, permissions: Issues = Read and write (add Discussions = Read and write if using Discussions). Nothing else.
2. **Turnstile**: Cloudflare dashboard → Turnstile → add site → copy the site key into `docs/index.html` (`data-sitekey`, replacing the test key) and keep the secret key.
3. **Pages project**: Workers & Pages → Create → Pages → connect this repo, build command empty, output directory `docs`. Or deploy from the CLI:
   ```bash
   npx wrangler pages deploy docs --project-name zephyros
   ```
4. **Secrets**:
   ```bash
   npx wrangler pages secret put GITHUB_TOKEN --project-name zephyros
   npx wrangler pages secret put TURNSTILE_SECRET --project-name zephyros
   ```
5. **KV** (private email store and rate limit):
   ```bash
   npx wrangler kv namespace create FEEDBACK_KV
   npx wrangler kv namespace create RATE_KV
   ```
   Uncomment the `[[kv_namespaces]]` blocks in `wrangler.toml` with the returned ids.
6. Set `ALLOWED_ORIGINS` in `wrangler.toml` to your real site origin(s), then redeploy.
7. Recommended: add a Cloudflare WAF rate-limiting rule for `/api/feedback` (hard limit; KV limiting is best-effort).

Read stored emails: `npx wrangler kv key list --binding FEEDBACK_KV` then `kv key get`.

Local test (Turnstile test keys): `npx wrangler pages dev docs --binding GITHUB_TOKEN=... TURNSTILE_SECRET=1x0000000000000000000000000000000AA`
