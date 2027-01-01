# FIRE OS

Local-first FIRE planning dashboard for portfolio tracking, retirement
calculations, insurance, ESOPs, and guarded AI guidance.

Live app: <https://fire-os-dd6d6.web.app>

## Documentation

Read the canonical guide in [docs/README.md](docs/README.md). It covers setup,
architecture, APIs, authentication, Assistant deployment, testing, and common
troubleshooting. Release history is in [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Quick start

```bash
npm ci
npm run dev
```

Open the URL printed by Vite. Guest mode works locally; Firebase credentials
are required for authentication and cloud sync.

## Assistant Worker secrets

The Cloudflare Worker (`worker/`) calls `@cf/zai-org/glm-4.7-flash` on Workers AI
directly through AI Gateway (`default`) and falls back to `openrouter/free` via
the gateway's stored OpenRouter Provider Key (BYOK). Never store an OpenRouter
API key in the repository, `worker/wrangler.toml`, or Worker secrets.

Set the required gateway auth token before deploying the Worker:

```bash
npx wrangler secret put CF_AIG_TOKEN --config worker/wrangler.toml
```

Use a Cloudflare API token with the **AI Gateway - Run** permission.

