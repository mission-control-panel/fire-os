# S11 — MCP servers in `.codex/config.toml` review (fire-os)

Date: 2026-12-19 · File: `.codex/config.toml` (tracked, 21 lines) · Verdict: **safe to keep tracked; no secrets**

## Inventory

| Server | Endpoint | Credentials in file? |
|---|---|---|
| `cloudflare`, `cloudflare-bindings`, `cloudflare-builds`, `cloudflare-docs`, `cloudflare-observability` | `https://*.mcp.cloudflare.com/mcp` (remote URLs) | No — remote hosted MCP, auth handled by the service/session |
| `github` | `https://api.githubcopilot.com/mcp` | No — `bearer_token_env_var = "GITHUB_TOKEN"` reads the token **from the environment** ✅ |
| `trello` | `https://mcp.trello.com/v1` | No — hosted Trello MCP; auth is an interactive/OAuth flow, nothing stored |

## Findings

- **No tokens, keys, emails, or machine-local paths** appear in the file. All entries are portable remote URLs, so committing it cannot leak credentials or break another machine.
- **Relevance to this repo is real:** Cloudflare servers match the Worker/Hosting deploy stack; GitHub matches repo governance; Trello matches the FIRE OS task system of record (AGENTS.md). All three belong in project config.
- **Consistency note:** `.mcp.json` (other MCP clients) is gitignored as "local config", while `.codex/config.toml` is tracked. That difference is justified here — `.mcp.json` may carry per-machine tokens, this file does not. Resolves TODO **R5** for the `.codex/` portion: **keep tracked** (intentionally shared, contains only portable server definitions).

## Recommendation

No change. If a Trello/GitHub token is ever added directly to this file instead of an env var, move it to an env var first and re-check.
