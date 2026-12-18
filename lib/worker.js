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
