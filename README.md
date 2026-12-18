# Ordered Failover Router

Paperclip AI connection router plugin: picks the first account in pool order that still has usage allowance.

## Behavior

- `usage_aware` pools: skips members at/over `thresholdPercent` or with a reached limit.
- Unknown usage **fails open** for API-key/unknown providers.
- Subscription accounts whose quota probe is unavailable (e.g. Claude without usage permission) are skipped rather than blindly selected.
- Returns `exhausted` with the soonest retry time when every member is blocked.
- Pinned task members stay pinned.

## Install

Install this folder as a local plugin in Paperclip, enable it, and enable experimental AI connection routers. Create a pool in the company's connection settings.

Requires a Paperclip version with `ai.connections.route` plugin support.

## Test

```bash
node --test
```

## License

MIT

## LLM / automation configuration

See [LLM_SETUP.md](LLM_SETUP.md) for machine-friendly API endpoints, payload examples, and rules. The plugin settings page also has a “Configure with an LLM” card that copies a ready-made prompt including current configuration.
