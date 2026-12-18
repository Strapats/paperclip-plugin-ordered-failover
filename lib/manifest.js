const manifest = {
  id: "ordered-failover-router",
  apiVersion: 1,
  version: "0.2.6",
  displayName: "Ordered Failover Router",
  description:
    "Connection pool that routes each new task to the first account, in pool order, that still has usage allowance.",
  author: "niclas",
  categories: ["automation"],
  capabilities: ["ai.connections.route", "plugin.state.read", "plugin.state.write"],
  aiConnectionRouter: {
    name: "Ordered failover pool",
    description:
      "Try accounts in the order listed and move to the next when one is near its usage limit. Turn on usage-aware skipping so limits are checked.",
  },
  entrypoints: { worker: "./lib/worker.js", ui: "./ui" },
  ui: {
    slots: [
      {
        type: "settingsPage",
        id: "ordered-failover-settings",
        displayName: "Failover Pool",
        exportName: "RouterSettingsPage",
      },
    ],
  },
};

export default manifest;
