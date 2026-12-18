# LLM setup guide — Ordered Failover Router

Plugin key: `ordered-failover-router`

All endpoints use the Paperclip base URL (for example `http://127.0.0.1:3101`) and the normal board/API authorization.

## Read current state

```http
POST /api/plugins/ordered-failover-router/data/routerPolicy
Content-Type: application/json

{ "companyId": "<companyId>" }
```

```http
POST /api/plugins/ordered-failover-router/data/llmGuide
Content-Type: application/json

{ "companyId": "<companyId>" }
```

Also useful:

- `GET /api/companies/<companyId>/ai-connection-pools` — pools, revisions, members.
- `GET /api/companies/<companyId>/ai-connections` — available accounts with `connectionId`, `grantId`, `provider`, `method`, `ownership`.

## Save router policy

```http
POST /api/plugins/ordered-failover-router/actions/saveRouterPolicy
Content-Type: application/json

{
  "companyId": "<companyId>",
  "params": {
    "companyId": "<companyId>",
    "policy": {
      "fallbackWaitSeconds": 900,
      "skipUnavailableSubscriptions": true
    }
  }
}
```

Policy fields:

- `fallbackWaitSeconds`: integer `5..86400`.
- `skipUnavailableSubscriptions`: boolean; `true` recommended.

## Save or create a pool

```http
POST /api/companies/<companyId>/ai-connection-pools
Content-Type: application/json

{
  "pluginKey": "ordered-failover-router",
  "id": "<existing-pool-id-if-updating>",
  "expectedRevision": 3,
  "config": {
    "name": "Strapats AI failover",
    "enabled": true,
    "mode": "usage_aware",
    "thresholdPercent": 85,
    "members": [
      {
        "id": "<uuid>",
        "binding": {
          "provider": "openai",
          "method": "subscription",
          "mode": "delegated",
          "connectionId": "<from /ai-connections>",
          "grantId": "<from /ai-connections>"
        },
        "profile": { "provider": "codex", "model": "gpt-6-astra" }
      }
    ]
  }
}
```

Rules:

- `config.members` order is priority order; first member is tried first.
- `binding` must reference an existing `connectionId` + `grantId` pair from `/ai-connections`.
- `mode` is `shared` for company-shared connections and `delegated` for personal connections.
- Profile must match the connection provider:
  - `openai` → `codex`
  - `anthropic` → `acpx` with `acpxAgent: "claude"`
  - `xai` → `acpx` with `acpxAgent: "grok"`
  - `openrouter` → `opencode` with an `openrouter/...` model
- `mode` is `usage_aware` or `round_robin`; `thresholdPercent` is `1..100`.
- When updating, send `id` and current `expectedRevision`. On a revision conflict, re-read and retry.
- Preserve fields and members you were not asked to change; do not invent IDs or model IDs.

## Safety checks after writing

Re-read `routerPolicy` and `/ai-connection-pools`, confirm `revision` increased, `enabled` is intended, member order matches priority, and every member has a valid model.
