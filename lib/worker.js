import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";
import { routeAiConnection } from "./route.js";

const plugin = definePlugin({
  async setup(ctx) {
    ctx.logger.info("Ordered failover router ready");
  },

  async onRouteAiConnection(request) {
    return routeAiConnection(request);
  },

  async onHealth() {
    return { status: "ok" };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
