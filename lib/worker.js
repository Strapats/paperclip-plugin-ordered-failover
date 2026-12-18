import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";
import { DEFAULT_ROUTER_POLICY, routeAiConnection } from "./route.js";

const POLICY_NAMESPACE = "ordered-failover";
const POLICY_KEY = "policy";

function normalizePolicy(value) {
  const policy = value && typeof value === "object" ? value : {};
  const seconds = Number(policy.fallbackWaitSeconds);
  return {
    fallbackWaitSeconds: Number.isFinite(seconds) && seconds >= 5 && seconds <= 86400
      ? Math.round(seconds)
      : DEFAULT_ROUTER_POLICY.fallbackWaitSeconds,
    skipUnavailableSubscriptions: policy.skipUnavailableSubscriptions !== false,
  };
}

function policyScope(companyId) {
  return {
    scopeKind: companyId ? "company" : "instance",
    ...(companyId ? { scopeId: companyId } : {}),
    namespace: POLICY_NAMESPACE,
    stateKey: POLICY_KEY,
  };
}

let pluginCtx = null;

async function loadPolicy(companyId) {
  if (!pluginCtx) return { ...DEFAULT_ROUTER_POLICY };
  try {
    const stored = await pluginCtx.state.get(policyScope(companyId));
    return normalizePolicy(stored);
  } catch {
    return { ...DEFAULT_ROUTER_POLICY };
  }
}

const plugin = definePlugin({
  async setup(ctx) {
    pluginCtx = ctx;
    ctx.data.register("routerPolicy", async (params) => {
      const companyId = typeof params?.companyId === "string" && params.companyId ? params.companyId : undefined;
      return { policy: await loadPolicy(companyId) };
    });
    ctx.actions.register("saveRouterPolicy", async (params) => {
      const companyId = typeof params?.companyId === "string" && params.companyId ? params.companyId : undefined;
      const policy = normalizePolicy(params?.policy);
      await ctx.state.set(policyScope(companyId), policy);
      return { policy };
    });
    ctx.data.register("llmGuide", async (params) => {
      const companyId = typeof params?.companyId === "string" && params.companyId ? params.companyId : undefined;
      return {
        pluginKey: "ordered-failover-router",
        purpose: "Configure AI connection pool routing order, member profiles, usage threshold, and fallback policy.",
        readEndpoints: [
          "POST /api/plugins/ordered-failover-router/data/routerPolicy { companyId }",
          "GET /api/companies/:companyId/ai-connection-pools",
          "GET /api/companies/:companyId/ai-connections",
        ],
        writeEndpoints: [
          "POST /api/plugins/ordered-failover-router/actions/saveRouterPolicy { companyId, params: { companyId, policy } }",
          "POST /api/companies/:companyId/ai-connection-pools { pluginKey: 'ordered-failover-router', id?, expectedRevision?, config }",
        ],
        schema: {
          policy: { fallbackWaitSeconds: "integer 5..86400 seconds", skipUnavailableSubscriptions: "boolean (recommended true)" },
          poolConfig: {
            name: "string",
            enabled: "boolean",
            mode: "usage_aware | round_robin",
            thresholdPercent: "integer 1..100",
            members: "ordered array; first = highest priority; each { id: uuid, binding: {provider, method, mode, connectionId, grantId}, profile: {provider: codex|acpx|opencode, model, acpxAgent? claude|grok, effort?} }",
          },
        },
        currentPolicy: await loadPolicy(companyId),
        warnings: [
          "Pool member order is the array order in config.members.",
          "Use only existing connectionId/grantId pairs returned by /ai-connections.",
          "For updates, send current id and expectedRevision; on conflict re-read and retry.",
          "Preserve fields you are not asked to change.",
        ],
      };
    });
    ctx.logger.info("Ordered failover router ready");
  },

  async onRouteAiConnection(request) {
    const policy = await loadPolicy(request?.companyId);
    return routeAiConnection(request, policy);
  },

  async onHealth() {
    return { status: "ok" };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
