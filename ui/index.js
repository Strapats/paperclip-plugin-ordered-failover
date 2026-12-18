import * as React from "react";
import { usePluginData, usePluginAction } from "@paperclipai/plugin-sdk/ui";

const h = React.createElement;
const { useEffect, useState } = React;

const PLUGIN_KEY = "ordered-failover-router";
const box = { border: "1px solid var(--border, #d4d4d8)", borderRadius: 8, padding: 12 };
const muted = { color: "var(--muted-foreground, #666)", fontSize: 12 };
const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 };
const inputStyle = { padding: 4, border: "1px solid var(--border, #ccc)", borderRadius: 4, width: "100%", boxSizing: "border-box", background: "var(--background, transparent)", color: "var(--foreground, inherit)", colorScheme: "inherit" };
const buttonStyle = { padding: "6px 12px", borderRadius: 4, border: "1px solid var(--border, #888)", cursor: "pointer", background: "var(--secondary, transparent)", color: "var(--foreground, inherit)" };
const smallButton = { ...buttonStyle, padding: "3px 8px", fontSize: 12 };
const badge = { display: "inline-flex", alignItems: "center", padding: "1px 7px", borderRadius: 999, border: "1px solid var(--border, #d4d4d8)", fontSize: 11, fontWeight: 600, color: "var(--foreground, inherit)" };

function clonePool(pool) {
  return {
    name: pool.name || "Ordered failover pool",
    enabled: pool.enabled === true,
    mode: pool.mode || "usage_aware",
    thresholdPercent: pool.thresholdPercent ?? 85,
    members: (pool.members || []).map((member) => ({
      id: member.id,
      binding: { ...(member.binding || {}) },
      profile: { ...(member.profile || {}) },
    })),
  };
}

function connectionKey(connection) {
  return `${connection.id}|${connection.grantId || ""}`;
}

function bindingForConnection(connection) {
  return {
    provider: connection.provider,
    method: connection.method,
    mode: connection.ownership === "shared" ? "shared" : "delegated",
    connectionId: connection.id,
    grantId: connection.grantId,
  };
}

function defaultProfileForConnection(connection) {
  const routedModel = connection?.routing?.models?.[0]?.id;
  if (connection?.provider === "openai") {
    return { provider: "codex", model: routedModel || "gpt-6-astra" };
  }
  if (connection?.provider === "anthropic") {
    return { provider: "acpx", acpxAgent: "claude", model: "claude-sonnet-4-6" };
  }
  if (connection?.provider === "xai") {
    return { provider: "acpx", acpxAgent: "grok", model: "grok-4.7" };
  }
  if (connection?.provider === "openrouter") {
    return { provider: "opencode", model: "openrouter/qwen/qwen3.7-flash" };
  }
  return { provider: "opencode", model: routedModel || "openrouter/qwen/qwen3.7-flash" };
}

function cleanProfile(profile) {
  const out = { provider: profile.provider, model: String(profile.model || "").trim() };
  if (profile.provider === "acpx" && profile.acpxAgent) out.acpxAgent = profile.acpxAgent;
  if (profile.effort && String(profile.effort).trim()) out.effort = String(profile.effort).trim();
  return out;
}

function cleanConfig(draft) {
  return {
    name: String(draft.name || "").trim(),
    enabled: draft.enabled === true,
    mode: draft.mode || "usage_aware",
    thresholdPercent: Number(draft.thresholdPercent),
    members: draft.members.map((member) => ({
      id: member.id,
      binding: {
        provider: member.binding.provider,
        method: member.binding.method,
        mode: member.binding.mode,
        connectionId: member.binding.connectionId,
        grantId: member.binding.grantId,
      },
      profile: cleanProfile(member.profile || {}),
    })),
  };
}

async function apiJson(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error?.message || body?.error || `HTTP ${res.status}`);
  return body;
}

function PoolEditor({ pool, draft, connections, companyId, onSaved, onRemove }) {
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);
  const [addKey, setAddKey] = useState(connections[0] ? connectionKey(connections[0]) : "");
  const baseConfig = clonePool(pool);
  const config = draft || baseConfig;
  const dirty = JSON.stringify(cleanConfig(config)) !== JSON.stringify(cleanConfig(baseConfig));

  function update(key, value) {
    onSaved(pool.id, { ...config, [key]: value }, false);
  }

  function setMember(index, updater) {
    const members = config.members.map((member, i) => (i === index ? updater(member) : member));
    update("members", members);
  }

  function moveMember(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= config.members.length) return;
    const members = [...config.members];
    const [item] = members.splice(index, 1);
    members.splice(target, 0, item);
    update("members", members);
  }

  function reorderMember(fromIndex, toIndex) {
    if (!Number.isInteger(fromIndex) || fromIndex < 0 || toIndex < 0 || fromIndex >= config.members.length || toIndex >= config.members.length || fromIndex === toIndex) return;
    const members = [...config.members];
    const [item] = members.splice(fromIndex, 1);
    members.splice(toIndex, 0, item);
    update("members", members);
  }

  function addMember() {
    const connection = connections.find((item) => connectionKey(item) === addKey);
    if (!connection) return;
    const member = {
      id: crypto.randomUUID(),
      binding: bindingForConnection(connection),
      profile: defaultProfileForConnection(connection),
    };
    update("members", [...config.members, member]);
  }

  async function save() {
    setSaving(true);
    setStatus("Saving…");
    try {
      const saved = await apiJson(`/api/companies/${companyId}/ai-connection-pools`, {
        method: "POST",
        body: JSON.stringify({
          pluginKey: PLUGIN_KEY,
          id: pool.id,
          expectedRevision: pool.revision,
          config: cleanConfig(config),
        }),
      });
      onSaved(pool.id, clonePool(saved), true);
      setStatus("Saved");
    } catch (err) {
      setStatus(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return h("div", { style: { ...box, display: "grid", gap: 14, background: "var(--card, transparent)" } },
    h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" } },
      h("div", { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
        h("strong", { style: { fontSize: 15 } }, config.name || pool.name || "Ordered failover pool"),
        h("span", { style: { ...badge, color: config.enabled ? "var(--green-11, #15803d)" : "var(--muted-foreground, #666)", borderColor: config.enabled ? "var(--green-11, #15803d)" : "var(--border, #d4d4d8)" } }, config.enabled ? "Enabled" : "Disabled"),
        h("span", { style: muted }, `${config.members.length} member${config.members.length === 1 ? "" : "s"} · revision ${pool.revision}`),
        dirty ? h("span", { style: { ...badge, color: "var(--amber-11, #b45309)", borderColor: "var(--amber-11, #b45309)" } }, "Unsaved changes") : null
      ),
      h("span", { style: { ...muted, color: status && /fail|error/i.test(status) ? "var(--destructive, #b91c1c)" : "var(--muted-foreground, #666)" } }, status || "")
    ),
    config.enabled ? null : h("div", { role: "status", style: { ...box, borderColor: "var(--amber-11, #b45309)", color: "var(--amber-11, #b45309)", fontSize: 12 } },
      "This pool is disabled. Agents bound to it will fail until it is enabled."),
    h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 } },
      h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
        "Pool name",
        h("input", { type: "text", value: config.name, onChange: (event) => update("name", event.target.value), style: inputStyle })
      ),
      h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
        "Routing mode",
        h("select", { value: config.mode, onChange: (event) => update("mode", event.target.value), style: inputStyle },
          h("option", { value: "usage_aware" }, "Usage-aware — skip accounts over threshold"),
          h("option", { value: "round_robin" }, "Round robin — rotate by order")
        ),
        h("span", { style: muted }, config.mode === "usage_aware" ? "Skips members whose usage reaches the threshold or whose subscription usage cannot be read." : "Rotates through members in order without checking usage.")
      ),
      h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
        `Skip at ${config.thresholdPercent}% usage`,
        h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
          h("input", {
            type: "range", min: 1, max: 100, value: config.thresholdPercent,
            "aria-label": "Usage threshold percent",
            onChange: (event) => update("thresholdPercent", Number(event.target.value)),
            style: { flex: 1, accentColor: "var(--foreground, #333)" },
          }),
          h("input", {
            type: "number", min: 1, max: 100, value: config.thresholdPercent,
            "aria-label": "Usage threshold percent value",
            onChange: (event) => update("thresholdPercent", Number(event.target.value)),
            style: { ...inputStyle, width: 72 },
          })
        ),
        h("span", { style: muted }, "Default 85%. Higher means use accounts longer before skipping.")
      ),
      h("label", { style: { display: "grid", gap: 4, fontSize: 12, alignContent: "center", cursor: "pointer" } },
        h("span", { style: { display: "inline-flex", gap: 6, alignItems: "center" } },
          h("input", { type: "checkbox", checked: config.enabled === true, onChange: (event) => update("enabled", event.target.checked) }),
          "Enable this pool"
        ),
        h("span", { style: muted }, "Usable by agents only while enabled.")
      )
    ),
    h("div", { style: { display: "grid", gap: 8 } },
      h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" } },
        h("strong", { style: { fontSize: 13 } }, "Members — priority order"),
        h("span", { style: muted }, "Drag the handle to reorder, or use ↑ / ↓.")
      ),
      h("span", { style: muted }, "The first eligible member with remaining usage wins. Subscription members are skipped when their usage cannot be read."),
      config.members.length === 0 ? h("div", { style: { ...box, borderColor: "var(--amber-11, #b45309)", color: "var(--amber-11, #b45309)", fontSize: 12 } }, "Pool needs at least one member.") : null,
      ...config.members.map((member, index) => {
        const selectedConnectionKey = `${member.binding.connectionId}|${member.binding.grantId || ""}`;
        const profile = member.profile || {};
        const connection = connections.find((c) => connectionKey(c) === selectedConnectionKey) || connections.find((c) => c.id === member.binding.connectionId);
        const isDragging = dragIndex === index;
        const isDropTarget = dragOverIndex === index && dragIndex !== null && dragIndex !== index;
        return h("div", {
          key: member.id,
          onDragOver: (event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            if (dragOverIndex !== index) setDragOverIndex(index);
          },
          onDragLeave: (event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setDragOverIndex((current) => (current === index ? null : current));
            }
          },
          onDrop: (event) => {
            event.preventDefault();
            let from = dragIndex;
            if (from === null) {
              const raw = event.dataTransfer.getData("text/plain");
              from = raw === "" ? null : Number(raw);
            }
            reorderMember(from, index);
            setDragIndex(null);
            setDragOverIndex(null);
          },
          style: {
            border: `1px solid ${isDropTarget ? "var(--foreground, #333)" : "var(--border, #e4e4e7)"}`,
            borderTopWidth: isDropTarget && dragIndex !== null && dragIndex > index ? 3 : 1,
            borderBottomWidth: isDropTarget && dragIndex !== null && dragIndex < index ? 3 : 1,
            borderRadius: 8,
            padding: 10,
            display: "grid",
            gap: 8,
            opacity: isDragging ? 0.45 : 1,
            background: "var(--background, transparent)",
            transition: "border-color 120ms ease, opacity 120ms ease",
          },
        },
          h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" } },
            h("div", { style: { display: "flex", gap: 8, alignItems: "center", minWidth: 0 } },
              h("span", {
                draggable: true,
                title: "Drag to reorder",
                "aria-label": `Drag to reorder member ${index + 1}`,
                onDragStart: (event) => {
                  setDragIndex(index);
                  setDragOverIndex(index);
                  event.dataTransfer.effectAllowed = "move";
                  try { event.dataTransfer.setData("text/plain", String(index)); } catch {}
                },
                onDragEnd: () => { setDragIndex(null); setDragOverIndex(null); },
                style: { cursor: "grab", userSelect: "none", padding: "2px 6px", border: "1px solid var(--border, #e4e4e7)", borderRadius: 4, color: "var(--muted-foreground, #666)", fontSize: 13 },
              }, "☰"),
              h("strong", { style: { overflow: "hidden", textOverflow: "ellipsis" } },
                `${index + 1}. ${connection?.name || member.binding.provider || "Member"}`),
              h("span", { style: muted }, `${member.binding.provider || "?"} / ${member.binding.method || "?"} / ${member.binding.mode || "?"}`)
            ),
            h("div", { style: { display: "flex", gap: 4, flexWrap: "wrap" } },
              h("button", { type: "button", style: smallButton, disabled: index === 0, onClick: () => moveMember(index, -1), title: "Move up" }, "↑"),
              h("button", { type: "button", style: smallButton, disabled: index === config.members.length - 1, onClick: () => moveMember(index, 1), title: "Move down" }, "↓"),
              h("button", { type: "button", style: smallButton, onClick: () => update("members", config.members.filter((_, i) => i !== index)) }, "Remove")
            )
          ),
          h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 } },
            h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "Connection",
              h("select", {
                value: connections.some((c) => connectionKey(c) === selectedConnectionKey) ? selectedConnectionKey : "",
                onChange: (event) => {
                  const nextConnection = connections.find((c) => connectionKey(c) === event.target.value);
                  if (!nextConnection) return;
                  setMember(index, (current) => ({
                    ...current,
                    binding: bindingForConnection(nextConnection),
                    profile: defaultProfileForConnection(nextConnection),
                  }));
                },
                style: inputStyle,
              },
                h("option", { value: "" }, "Select connection…"),
                ...connections.map((item) =>
                  h("option", { key: connectionKey(item), value: connectionKey(item) },
                    `${item.name || item.id} · ${item.provider}/${item.method}/${item.ownership || "?"}`)
                )
              )
            ),
            h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "Profile provider",
              h("select", {
                value: profile.provider || "codex",
                onChange: (event) => setMember(index, (current) => ({
                  ...current,
                  profile: { ...current.profile, provider: event.target.value, ...(event.target.value === "acpx" ? { acpxAgent: current.profile.acpxAgent || "claude" } : { acpxAgent: undefined }) },
                })),
                style: inputStyle,
              },
                h("option", { value: "codex" }, "codex"),
                h("option", { value: "acpx" }, "acpx"),
                h("option", { value: "opencode" }, "opencode")
              )
            ),
            profile.provider === "acpx" ? h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "ACP agent",
              h("select", {
                value: profile.acpxAgent || "claude",
                onChange: (event) => setMember(index, (current) => ({ ...current, profile: { ...current.profile, acpxAgent: event.target.value } })),
                style: inputStyle,
              },
                h("option", { value: "claude" }, "claude"),
                h("option", { value: "grok" }, "grok")
              )
            ) : null,
            h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "Model",
              h("input", {
                type: "text",
                value: profile.model || "",
                onChange: (event) => setMember(index, (current) => ({ ...current, profile: { ...current.profile, model: event.target.value } })),
                style: inputStyle,
              })
            ),
            h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "Effort (optional)",
              h("input", {
                type: "text",
                value: profile.effort || "",
                onChange: (event) => setMember(index, (current) => ({ ...current, profile: { ...current.profile, effort: event.target.value } })),
                style: inputStyle,
              })
            )
          ),
          h("details", { style: { ...muted } },
            h("summary", { style: { cursor: "pointer" } }, "Technical details"),
            h("div", { style: { ...mono, marginTop: 4 } }, `connection: ${member.binding.connectionId}`),
            h("div", { style: { ...mono } }, `grant: ${member.binding.grantId}`)
          )
        );
      }),
      h("div", { style: { ...box, display: "grid", gap: 8, padding: 10, borderStyle: "dashed" } },
        h("strong", { style: { fontSize: 13 } }, "Add another connection"),
        connections.length === 0 ? h("span", { style: { ...muted, color: "var(--amber-11, #b45309)" } }, "No usable AI connections found. Connect an account under Settings → Connections first.") : h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
          h("select", { value: addKey, onChange: (event) => setAddKey(event.target.value), "aria-label": "Connection to add", style: { ...inputStyle, maxWidth: 360 } },
            ...connections.map((item) =>
              h("option", { key: connectionKey(item), value: connectionKey(item) },
                `${item.name || item.id} · ${item.provider}/${item.method}/${item.ownership || "?"}`)
            )
          ),
          h("button", { type: "button", style: buttonStyle, disabled: !connections.length, onClick: addMember }, "+ Add member")
        )
      )
    ),
    h("div", { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
      h("button", { type: "button", style: buttonStyle, disabled: saving || !dirty, onClick: save }, saving ? "Saving…" : "Save pool"),
      h("button", { type: "button", style: buttonStyle, disabled: saving || !dirty, onClick: () => { setStatus(null); onSaved(pool.id, clonePool(pool), false); } }, "Reset"),
      h("span", { style: { flex: 1 } }),
      h("button", { type: "button", style: { ...buttonStyle, color: "var(--destructive, #b91c1c)", borderColor: "var(--destructive, #b91c1c)" }, disabled: saving, onClick: () => onRemove(pool) }, "Delete pool")
    )
  );
}

function RouterPolicyPanel({ companyId }) {
  const { data, loading, error, refresh } = usePluginData("routerPolicy", { companyId: companyId || null });
  const savePolicy = usePluginAction("saveRouterPolicy");
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data?.policy) setForm({ ...data.policy });
  }, [data?.policy]);

  if (loading && !data) return h("div", { style: { ...box, ...muted } }, "Loading router policy…");
  if (error && !data) return h("div", { style: { ...box, borderColor: "var(--destructive, #b91c1c)", color: "var(--destructive, #b91c1c)" } }, "Router policy unavailable: " + (error.message || String(error)));

  const stored = data?.policy || { fallbackWaitSeconds: 900, skipUnavailableSubscriptions: true };
  const policy = form || stored;
  const dirty = JSON.stringify(policy) !== JSON.stringify(stored);
  const minutes = Math.max(1, Math.round(Number(policy.fallbackWaitSeconds || 900) / 60));

  function update(key, value) {
    setStatus(null);
    setForm({ ...policy, [key]: value });
  }

  async function onSave() {
    setSaving(true);
    setStatus("Saving…");
    try {
      const result = await savePolicy({ companyId, policy });
      if (result?.policy) setForm({ ...result.policy });
      if (typeof refresh === "function") refresh();
      setStatus("Saved");
    } catch (err) {
      setStatus(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return h("div", { style: { ...box, display: "grid", gap: 12, background: "var(--card, transparent)" } },
    h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" } },
      h("div", null,
        h("strong", { style: { fontSize: 14 } }, "Fallback & subscription policy"),
        h("div", { style: muted }, "Applies to every routing decision this plugin makes for the company.")
      ),
      h("span", { style: { ...muted, color: status && /fail|error/i.test(status) ? "var(--destructive, #b91c1c)" : "var(--muted-foreground, #666)" } }, status || (dirty ? "Unsaved changes" : ""))
    ),
    h("div", { style: { ...box, display: "grid", gap: 8 } },
      h("label", { style: { display: "grid", gap: 4, fontSize: 12 } },
        h("span", { style: { display: "flex", justifyContent: "space-between", gap: 8 } },
          h("strong", null, "Fallback retry wait"),
          h("span", { style: muted }, `${minutes} min`),
        ),
        h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
          h("input", {
            type: "range", min: 30, max: 3600, step: 30,
            value: Math.min(3600, Math.max(30, Number(policy.fallbackWaitSeconds) || 900)),
            "aria-label": "Fallback retry wait seconds",
            onChange: (event) => update("fallbackWaitSeconds", Number(event.target.value)),
            style: { flex: 1, accentColor: "var(--foreground, #333)" },
          }),
          h("input", {
            type: "number", min: 5, max: 86400,
            value: policy.fallbackWaitSeconds,
            "aria-label": "Fallback retry wait seconds value",
            onChange: (event) => update("fallbackWaitSeconds", Number(event.target.value)),
            style: { ...inputStyle, width: 86 },
          })
        ),
        h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" } },
          ...[["5 min", 300], ["15 min", 900], ["30 min", 1800], ["60 min", 3600]].map(([label, value]) =>
            h("button", { key: value, type: "button", style: smallButton, onClick: () => update("fallbackWaitSeconds", value) }, label)
          ),
          h("span", { style: muted }, "Used when all members are blocked and none has a known reset time.")
        )
      ),
      h("label", { style: { display: "grid", gap: 3, fontSize: 12, cursor: "pointer" } },
        h("span", { style: { display: "inline-flex", gap: 6, alignItems: "center" } },
          h("input", {
            type: "checkbox",
            checked: policy.skipUnavailableSubscriptions !== false,
            onChange: (event) => update("skipUnavailableSubscriptions", event.target.checked),
          }),
          "Skip subscription members when usage cannot be read"
        ),
        h("span", { style: muted }, "Recommended. Prevents blindly picking a Claude or Codex subscription when its quota probe is unavailable.")
      )
    ),
    h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
      h("button", { type: "button", style: buttonStyle, disabled: saving || !dirty, onClick: onSave }, saving ? "Saving…" : "Save policy"),
      h("button", { type: "button", style: buttonStyle, disabled: saving || !dirty, onClick: () => { setStatus(null); setForm({ ...stored }); } }, "Reset")
    )
  );
}

function modelRequestForConnection(connection, profile) {
  if (connection?.routing?.models?.length) {
    return { staticModels: connection.routing.models.map((model) => ({ id: model.id, label: model.label || model.id })) };
  }
  if (connection?.provider === "openrouter") {
    return { adapterType: "opencode_local", params: { provider: "openrouter" } };
  }
  if (profile?.provider === "codex") {
    return { adapterType: "paperclip_runner", params: { provider: "codex" } };
  }
  if (profile?.provider === "acpx") {
    return { adapterType: "paperclip_runner", params: { provider: "acpx", acpxAgent: profile.acpxAgent || "claude" } };
  }
  if (profile?.provider === "opencode") {
    return { adapterType: "paperclip_runner", params: { provider: "opencode" } };
  }
  return null;
}

async function fetchModelsForConnection(companyId, connection, profile) {
  const request = modelRequestForConnection(connection, profile);
  if (!request) return [];
  if (request.staticModels) return request.staticModels;
  const query = new URLSearchParams(request.params).toString();
  const res = await fetch(`/api/companies/${companyId}/adapters/${request.adapterType}/models?${query}`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? body.map((model) => ({ id: model.id, label: model.label || model.id })) : [];
}

function RouterSetupWizard({ companyId, pools, connections, onSaved, onSwitchAdvanced }) {
  const existingPool = pools[0] || null;
  const { data: policyData } = usePluginData("routerPolicy", { companyId: companyId || null });
  const savePolicy = usePluginAction("saveRouterPolicy");
  const [step, setStep] = useState(0);
  const [pool, setPool] = useState(() => existingPool ? clonePool(existingPool) : {
    name: "My AI failover pool",
    enabled: true,
    mode: "usage_aware",
    thresholdPercent: 85,
    members: [],
  });
  const [policyForm, setPolicyForm] = useState(null);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [stepError, setStepError] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);
  const [modelsByConnection, setModelsByConnection] = useState({});
  const [customModelIds, setCustomModelIds] = useState(() => new Set());

  useEffect(() => {
    if (policyData?.policy && !policyForm) setPolicyForm({ ...policyData.policy });
  }, [policyData?.policy]);

  const connectionSignature = connections.map(connectionKey).join(",");
  useEffect(() => {
    let cancelled = false;
    if (!companyId || connections.length === 0) return;
    setModelsByConnection((prev) => {
      const next = { ...prev };
      for (const connection of connections) {
        const key = connectionKey(connection);
        if (!next[key]) next[key] = { loading: true, models: [], error: null };
      }
      return next;
    });
    Promise.all(connections.map(async (connection) => {
      const key = connectionKey(connection);
      try {
        const models = await fetchModelsForConnection(companyId, connection, defaultProfileForConnection(connection));
        return [key, { loading: false, models, error: null }];
      } catch (err) {
        return [key, { loading: false, models: [], error: err?.message || String(err) }];
      }
    })).then((entries) => {
      if (cancelled) return;
      setModelsByConnection((prev) => {
        const next = { ...prev };
        for (const [key, value] of entries) next[key] = value;
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [companyId, connectionSignature]);

  const policy = policyForm || policyData?.policy || { fallbackWaitSeconds: 900, skipUnavailableSubscriptions: true };
  const STEPS = [
    { title: "Pool basics", hint: "Name the pool and choose how it should behave." },
    { title: "Pick accounts", hint: "Choose which accounts to try, in priority order." },
    { title: "Skip & retry rules", hint: "Decide when to skip an account and how long to wait before retrying." },
    { title: "Review & save", hint: "Check the summary and save your setup." },
  ];

  function updatePool(patch) {
    setStepError(null);
    setPool((prev) => ({ ...prev, ...patch }));
  }

  function addConnectionToPool(connection) {
    if (!connection) return;
    setStepError(null);
    setPool((prev) => {
      const exists = prev.members.some((member) => member.binding.connectionId === connection.id && (member.binding.grantId || "") === (connection.grantId || ""));
      if (exists) return prev;
      const member = {
        id: crypto.randomUUID(),
        binding: bindingForConnection(connection),
        profile: defaultProfileForConnection(connection),
      };
      return { ...prev, members: [...prev.members, member] };
    });
  }

  function updateMember(index, patch) {
    setPool((prev) => ({
      ...prev,
      members: prev.members.map((member, i) => (i === index ? { ...member, ...patch } : member)),
    }));
  }

  function removeMember(index) {
    setPool((prev) => ({ ...prev, members: prev.members.filter((_, i) => i !== index) }));
  }

  function reorderMember(fromIndex, toIndex) {
    if (!Number.isInteger(fromIndex) || fromIndex < 0 || toIndex < 0 || fromIndex >= pool.members.length || toIndex >= pool.members.length || fromIndex === toIndex) return;
    setPool((prev) => {
      const members = [...prev.members];
      const [item] = members.splice(fromIndex, 1);
      members.splice(toIndex, 0, item);
      return { ...prev, members };
    });
  }

  function moveMember(index, direction) {
    reorderMember(index, index + direction);
  }

  function updatePolicy(patch) {
    setStepError(null);
    setPolicyForm({ ...policy, ...patch });
  }

  function next() {
    setStepError(null);
    if (step === 0 && !String(pool.name || "").trim()) {
      setStepError("Give the pool a name before continuing.");
      return;
    }
    if (step === 1 && pool.members.length === 0) {
      setStepError("Add at least one account to the pool before continuing.");
      return;
    }
    setStep((value) => Math.min(STEPS.length - 1, value + 1));
  }

  async function finish() {
    setSaving(true);
    setStatus("Saving your setup…");
    try {
      await apiJson(`/api/companies/${companyId}/ai-connection-pools`, {
        method: "POST",
        body: JSON.stringify({
          pluginKey: PLUGIN_KEY,
          ...(existingPool ? { id: existingPool.id, expectedRevision: existingPool.revision } : {}),
          config: cleanConfig(pool),
        }),
      });
      await savePolicy({ companyId, policy });
      onSaved?.();
      setDone(true);
      setStatus(null);
    } catch (err) {
      setStatus(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return h("div", { style: { ...box, display: "grid", gap: 12, background: "var(--card, transparent)" } },
      h("div", { style: { display: "grid", gap: 4 } },
        h("strong", { style: { fontSize: 16, color: "var(--green-11, #15803d)" } }, "✓ Failover setup saved"),
        h("span", { style: muted }, "Agents bound to this pool will now try the accounts below in order."),
      ),
      h("div", { style: { ...box, display: "grid", gap: 4, background: "var(--background, transparent)" } },
        h("div", null, h("strong", null, pool.name), ` · ${pool.enabled ? "Enabled" : "Disabled"} · ${pool.mode === "usage_aware" ? "Usage-aware" : "Round robin"} · skip at ${pool.thresholdPercent}%`),
        ...pool.members.map((member, index) => {
          const connection = connections.find((c) => connectionKey(c) === `${member.binding.connectionId}|${member.binding.grantId || ""}`);
          return h("div", { key: member.id, style: muted }, `${index + 1}. ${connection?.name || member.binding.provider} · model ${member.profile?.model || "—"}`);
        }),
        h("div", { style: { ...muted, marginTop: 4 } }, `Retry wait: ${Math.round(policy.fallbackWaitSeconds / 60)} min · ${policy.skipUnavailableSubscriptions !== false ? "Subscriptions with unreadable usage are skipped" : "Unknown subscription usage is allowed"}`)
      ),
      h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
        h("button", { type: "button", style: buttonStyle, onClick: onSwitchAdvanced }, "Open advanced settings"),
        h("button", { type: "button", style: buttonStyle, onClick: () => { setDone(false); setStep(0); } }, "Run wizard again")
      )
    );
  }

  const current = STEPS[step];
  return h("div", { style: { ...box, display: "grid", gap: 14, background: "var(--card, transparent)" } },
    h("div", { style: { display: "grid", gap: 6 } },
      h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" } },
        h("strong", { style: { fontSize: 15 } }, `Setup wizard · ${current.title}`),
        h("span", { style: muted }, `Step ${step + 1} of ${STEPS.length}`)
      ),
      h("div", { style: { display: "flex", gap: 4 } },
        ...STEPS.map((item, index) => h("div", { key: item.title, style: { flex: 1, height: 4, borderRadius: 999, background: index <= step ? "var(--foreground, #333)" : "var(--border, #e4e4e7)" }, title: item.title }))
      ),
      h("span", { style: muted }, current.hint)
    ),
    stepError ? h("div", { role: "alert", style: { ...box, borderColor: "var(--destructive, #b91c1c)", color: "var(--destructive, #b91c1c)", fontSize: 12 } }, stepError) : null,
    step === 0 ? h("div", { style: { display: "grid", gap: 12 } },
      h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
        "Pool name",
        h("input", { type: "text", value: pool.name, onChange: (event) => updatePool({ name: event.target.value }), placeholder: "e.g. My AI failover pool", style: inputStyle })
      ),
      h("label", { style: { display: "inline-flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" } },
        h("input", { type: "checkbox", checked: pool.enabled === true, onChange: (event) => updatePool({ enabled: event.target.checked }) }),
        "Enable this pool for agents"
      ),
      h("div", { style: { display: "grid", gap: 8 } },
        h("strong", { style: { fontSize: 13 } }, "How should it choose an account?"),
        h("label", { style: { ...box, display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer", background: "var(--background, transparent)" } },
          h("input", { type: "radio", name: "router-mode", checked: pool.mode === "usage_aware", onChange: () => updatePool({ mode: "usage_aware" }), style: { marginTop: 3 } }),
          h("span", null,
            h("strong", { style: { fontSize: 13 } }, "Skip accounts near their limit — recommended"),
            h("div", { style: muted }, "Try accounts from top to bottom and skip one when its remaining usage is low.")
          )
        ),
        h("label", { style: { ...box, display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer", background: "var(--background, transparent)" } },
          h("input", { type: "radio", name: "router-mode", checked: pool.mode === "round_robin", onChange: () => updatePool({ mode: "round_robin" }), style: { marginTop: 3 } }),
          h("span", null,
            h("strong", { style: { fontSize: 13 } }, "Rotate through accounts in order"),
            h("div", { style: muted }, "Use each account in turn without checking usage.")
          )
        )
      )
    ) : null,
    step === 1 ? h("div", { style: { display: "grid", gap: 12 } },
      h("div", { style: { display: "grid", gap: 8 } },
        h("strong", { style: { fontSize: 13 } }, "1. Pick the accounts to use"),
        connections.length === 0
          ? h("div", { style: { ...box, ...muted, color: "var(--amber-11, #b45309)" } }, "No accounts available yet. Add an account in Paperclip Settings → Connections first, then reload this page.")
          : h("div", { style: { display: "grid", gap: 6 } },
              ...connections.map((connection) => {
                const key = connectionKey(connection);
                const addedIndex = pool.members.findIndex((member) => member.binding.connectionId === connection.id && (member.binding.grantId || "") === (connection.grantId || ""));
                const added = addedIndex >= 0;
                return h("div", { key, style: { ...box, display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap", background: "var(--background, transparent)" } },
                  h("div", null,
                    h("strong", null, connection.name || connection.id),
                    h("div", { style: muted }, `${connection.provider} · ${connection.method} · ${connection.ownership === "shared" ? "company shared" : "personal"}`)
                  ),
                  added
                    ? h("span", { style: { ...badge, color: "var(--green-11, #15803d)", borderColor: "var(--green-11, #15803d)" } }, `✓ Added · priority ${addedIndex + 1}`)
                    : h("button", { type: "button", style: buttonStyle, onClick: () => addConnectionToPool(connection) }, "+ Add to pool")
                );
              })
            )
      ),
      h("div", { style: { display: "grid", gap: 8 } },
        h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" } },
          h("strong", { style: { fontSize: 13 } }, "2. Set priority order & model"),
          h("span", { style: muted }, "First account is tried first. Drag ☰ or use ↑ / ↓.")
        ),
        pool.members.length === 0 ? h("div", { style: { ...box, ...muted } }, "No accounts added yet. Add at least one account above.") : null,
        ...pool.members.map((member, index) => {
          const selectedKey = `${member.binding.connectionId}|${member.binding.grantId || ""}`;
          const connection = connections.find((c) => connectionKey(c) === selectedKey) || connections.find((c) => c.id === member.binding.connectionId);
          const isDragging = dragIndex === index;
          const isDropTarget = dragOverIndex === index && dragIndex !== null && dragIndex !== index;
          const modelInfo = modelsByConnection[selectedKey] || { loading: true, models: [], error: null };
          const models = modelInfo.models || [];
          const currentModel = member.profile?.model || "";
          const isCustomModel = customModelIds.has(member.id);
          const inList = models.some((model) => model.id === currentModel);
          return h("div", {
            key: member.id,
            onDragOver: (event) => { event.preventDefault(); if (dragOverIndex !== index) setDragOverIndex(index); },
            onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragOverIndex((current) => (current === index ? null : current)); },
            onDrop: (event) => { event.preventDefault(); reorderMember(dragIndex, index); setDragIndex(null); setDragOverIndex(null); },
            style: { ...box, display: "grid", gap: 8, background: "var(--background, transparent)", borderColor: isDropTarget ? "var(--foreground, #333)" : "var(--border, #e4e4e7)", opacity: isDragging ? 0.45 : 1 },
          },
            h("div", { style: { display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" } },
              h("div", { style: { display: "flex", gap: 8, alignItems: "center", minWidth: 0 } },
                h("span", {
                  draggable: true, title: "Drag to reorder", "aria-label": `Drag to reorder account ${index + 1}`,
                  onDragStart: (event) => { setDragIndex(index); setDragOverIndex(index); event.dataTransfer.effectAllowed = "move"; try { event.dataTransfer.setData("text/plain", String(index)); } catch {} },
                  onDragEnd: () => { setDragIndex(null); setDragOverIndex(null); },
                  style: { cursor: "grab", userSelect: "none", padding: "2px 6px", border: "1px solid var(--border, #e4e4e7)", borderRadius: 4, color: "var(--muted-foreground, #666)" },
                }, "☰"),
                h("span", { style: badge }, `Priority ${index + 1}`),
                h("strong", null, connection?.name || member.binding.provider || "Account")
              ),
              h("div", { style: { display: "flex", gap: 4 } },
                h("button", { type: "button", style: smallButton, disabled: index === 0, onClick: () => moveMember(index, -1), title: "Move up" }, "↑"),
                h("button", { type: "button", style: smallButton, disabled: index === pool.members.length - 1, onClick: () => moveMember(index, 1), title: "Move down" }, "↓"),
                h("button", { type: "button", style: smallButton, onClick: () => removeMember(index) }, "Remove")
              )
            ),
            h("label", { style: { display: "grid", gap: 3, fontSize: 12 } },
              "Model for this account",
              modelInfo.loading && models.length === 0
                ? h("div", { style: muted }, "Loading available models…")
                : (models.length === 0 || isCustomModel)
                  ? h("div", { style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } },
                      h("input", {
                        type: "text",
                        value: currentModel,
                        placeholder: "Enter model ID",
                        "aria-label": `${connection?.name || "account"} model`,
                        onChange: (event) => updateMember(index, { profile: { ...member.profile, model: event.target.value } }),
                        style: { ...inputStyle, maxWidth: 320 },
                      }),
                      models.length > 0 ? h("button", { type: "button", style: smallButton, onClick: () => setCustomModelIds((prev) => { const next = new Set(prev); next.delete(member.id); return next; }) }, "Choose from list") : null
                    )
                  : h("select", {
                      value: inList ? currentModel : (currentModel ? currentModel : ""),
                      "aria-label": `${connection?.name || "account"} model`,
                      onChange: (event) => {
                        const value = event.target.value;
                        if (value === "__custom__") {
                          updateMember(index, { profile: { ...member.profile, model: "" } });
                          setCustomModelIds((prev) => new Set(prev).add(member.id));
                        } else {
                          updateMember(index, { profile: { ...member.profile, model: value } });
                        }
                      },
                      style: inputStyle,
                    },
                      ...(currentModel ? [] : [h("option", { key: "__choose", value: "" }, "Choose a model…")]),
                      ...(currentModel && !inList ? [h("option", { key: "__current", value: currentModel }, `${currentModel} (current)`) ] : []),
                      ...models.map((model) => h("option", { key: model.id, value: model.id }, model.label || model.id)),
                      h("option", { key: "__custom__", value: "__custom__" }, "Other / custom model…")
                    ),
              modelInfo.error ? h("span", { style: muted }, `Could not load models (${modelInfo.error}); you can type the model ID instead.`) : null,
              models.length > 0 && !isCustomModel ? h("span", { style: muted }, `${models.length} model${models.length === 1 ? "" : "s"} available for this account.`) : null
            )
          );
        })
      )
    ) : null,
    step === 2 ? h("div", { style: { display: "grid", gap: 12 } },
      h("div", { style: { ...box, display: "grid", gap: 8, background: "var(--background, transparent)" } },
        h("label", { style: { display: "grid", gap: 4, fontSize: 12 } },
          h("span", { style: { display: "flex", justifyContent: "space-between", gap: 8 } },
            h("strong", null, "Skip an account when usage reaches"),
            h("span", { style: muted }, `${pool.thresholdPercent}%`)
          ),
          h("input", { type: "range", min: 1, max: 100, value: pool.thresholdPercent, onChange: (event) => updatePool({ thresholdPercent: Number(event.target.value) }), style: { accentColor: "var(--foreground, #333)" } }),
          h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
            ...[["70% (cautious)", 70], ["85% (recommended)", 85], ["95% (maximize use)", 95]].map(([label, value]) =>
              h("button", { key: value, type: "button", style: smallButton, onClick: () => updatePool({ thresholdPercent: value }) }, label)
            )
          ),
          h("span", { style: muted }, "Lower values move to the next account sooner. Higher values use the current account longer.")
        )
      ),
      h("label", { style: { ...box, display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer", background: "var(--background, transparent)" } },
        h("input", { type: "checkbox", checked: policy.skipUnavailableSubscriptions !== false, onChange: (event) => updatePolicy({ skipUnavailableSubscriptions: event.target.checked }), style: { marginTop: 3 } }),
        h("span", null,
          h("strong", { style: { fontSize: 13 } }, "Skip subscription accounts when usage cannot be checked — recommended"),
          h("div", { style: muted }, "Avoids trying a Claude or Codex subscription blindly when its quota cannot be read.")
        )
      ),
      h("div", { style: { ...box, display: "grid", gap: 8, background: "var(--background, transparent)" } },
        h("label", { style: { display: "grid", gap: 4, fontSize: 12 } },
          h("span", { style: { display: "flex", justifyContent: "space-between", gap: 8 } },
            h("strong", null, "When all accounts are blocked, retry after"),
            h("span", { style: muted }, `${Math.max(1, Math.round(Number(policy.fallbackWaitSeconds || 900) / 60))} min`)
          ),
          h("input", { type: "range", min: 60, max: 3600, step: 60, value: Math.min(3600, Math.max(60, Number(policy.fallbackWaitSeconds) || 900)), onChange: (event) => updatePolicy({ fallbackWaitSeconds: Number(event.target.value) }), style: { accentColor: "var(--foreground, #333)" } }),
          h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
            ...[["5 min", 300], ["15 min (recommended)", 900], ["30 min", 1800], ["60 min", 3600]].map(([label, value]) =>
              h("button", { key: value, type: "button", style: smallButton, onClick: () => updatePolicy({ fallbackWaitSeconds: value }) }, label)
            )
          )
        )
      )
    ) : null,
    step === 3 ? h("div", { style: { display: "grid", gap: 10 } },
      h("div", { style: { ...box, display: "grid", gap: 6, background: "var(--background, transparent)" } },
        h("strong", null, pool.name),
        h("div", { style: muted }, `${pool.enabled ? "Enabled" : "Disabled"} · ${pool.mode === "usage_aware" ? "Usage-aware" : "Round robin"} · skip at ${pool.thresholdPercent}% · retry wait ${Math.max(1, Math.round(policy.fallbackWaitSeconds / 60))} min`),
        ...pool.members.map((member, index) => {
          const connection = connections.find((c) => connectionKey(c) === `${member.binding.connectionId}|${member.binding.grantId || ""}`);
          return h("div", { key: member.id, style: { fontSize: 13 } }, `${index + 1}. ${connection?.name || member.binding.provider} — model ${member.profile?.model || "—"}`);
        })
      ),
      h("div", { style: { ...muted } }, `${policy.skipUnavailableSubscriptions !== false ? "Subscription accounts with unreadable usage will be skipped." : "Subscription accounts with unreadable usage will still be tried."}`),
      status ? h("div", { role: "status", style: { ...muted, color: /fail|error/i.test(status) ? "var(--destructive, #b91c1c)" : "var(--muted-foreground, #666)" } }, status) : null
    ) : null,
    h("div", { style: { display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", marginTop: 4 } },
      h("div", { style: { display: "flex", gap: 8 } },
        step > 0 ? h("button", { type: "button", style: buttonStyle, disabled: saving, onClick: () => { setStepError(null); setStep((value) => value - 1); } }, "Back") : null,
        step < STEPS.length - 1
          ? h("button", { type: "button", style: buttonStyle, onClick: next }, "Next")
          : h("button", { type: "button", style: buttonStyle, disabled: saving, onClick: finish }, saving ? "Saving…" : "Save setup")
      ),
      h("button", { type: "button", style: smallButton, onClick: onSwitchAdvanced }, "Skip wizard — advanced settings")
    )
  );
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function RouterLlmCard({ companyId, pools, connections }) {
  const { data: policyData } = usePluginData("routerPolicy", { companyId: companyId || null });
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:3101";
  const policy = policyData?.policy || { fallbackWaitSeconds: 900, skipUnavailableSubscriptions: true };
  const compactPools = (pools || []).map((pool) => ({
    id: pool.id,
    revision: pool.revision,
    name: pool.name,
    enabled: pool.enabled,
    mode: pool.mode,
    thresholdPercent: pool.thresholdPercent,
    members: (pool.members || []).map((member) => ({ id: member.id, binding: member.binding, profile: member.profile })),
  }));
  const compactConnections = (connections || []).map((connection) => ({
    connectionId: connection.id,
    grantId: connection.grantId,
    name: connection.name,
    provider: connection.provider,
    method: connection.method,
    ownership: connection.ownership,
  }));
  const prompt = [
    "You are configuring the Paperclip Ordered Failover Router plugin for company " + companyId + ".",
    "Base URL: " + origin,
    "",
    "GOAL",
    "Maintain the AI connection pool (ordered failover accounts) and router policy. Understand the current state before writing.",
    "",
    "READ CURRENT STATE",
    "- Router policy: POST " + origin + "/api/plugins/ordered-failover-router/data/routerPolicy",
    '  Body: {"companyId":"' + companyId + '"}',
    "- Pools: GET " + origin + "/api/companies/" + companyId + "/ai-connection-pools",
    "- Available AI connections: GET " + origin + "/api/companies/" + companyId + "/ai-connections",
    "- Plugin guide: POST " + origin + "/api/plugins/ordered-failover-router/data/llmGuide",
    "",
    "WRITE",
    "- Save policy: POST " + origin + "/api/plugins/ordered-failover-router/actions/saveRouterPolicy",
    '  Body: {"companyId":"' + companyId + '","params":{"companyId":"' + companyId + '","policy":{"fallbackWaitSeconds":900,"skipUnavailableSubscriptions":true}}}',
    "- Save/create pool: POST " + origin + "/api/companies/" + companyId + "/ai-connection-pools",
    '  Body: {"pluginKey":"ordered-failover-router","id":"<existing-pool-id-if-updating>","expectedRevision":<pool-revision-if-updating>,"config":{"name":"...","enabled":true,"mode":"usage_aware","thresholdPercent":85,"members":[{"id":"<uuid>","binding":{"provider":"openai","method":"subscription","mode":"delegated","connectionId":"<from /ai-connections>","grantId":"<from /ai-connections>"},"profile":{"provider":"codex","model":"gpt-6-astra"}}]}}',
    "",
    "RULES",
    "- config.members array order is priority order: first account is tried first.",
    "- Pool member binding must use an existing connectionId + grantId pair from /ai-connections. Choose mode shared for company-shared connections, delegated for personal connections.",
    "- Member profile provider must match the connection: openai -> codex; anthropic -> acpx with acpxAgent claude; xai -> acpx with acpxAgent grok; openrouter -> opencode with openrouter/... model.",
    "- thresholdPercent is 1..100. mode is usage_aware or round_robin.",
    "- When updating a pool, send its current id and expectedRevision. If you get a revision conflict, re-read and retry.",
    "- fallbackWaitSeconds is 5..86400. skipUnavailableSubscriptions is boolean (true recommended).",
    "- Preserve fields and members you were not asked to change. Do not invent IDs or models.",
    "",
    "CURRENT POLICY",
    JSON.stringify(policy, null, 2),
    "",
    "CURRENT POOLS",
    JSON.stringify(compactPools, null, 2),
    "",
    "AVAILABLE CONNECTIONS",
    JSON.stringify(compactConnections, null, 2),
  ].join("\n");

  async function onCopy() {
    const ok = await copyToClipboard(prompt);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2500);
  }

  return h("details", { style: box },
    h("summary", { style: { cursor: "pointer", fontWeight: 600, fontSize: 13 } }, "Configure with an LLM — copy ready-made instructions"),
    h("div", { style: { ...muted, marginTop: 6 } }, "Give this prompt to an LLM agent. It includes the API endpoints, rules, and your current configuration."),
    h("div", { style: { display: "flex", gap: 8, alignItems: "center", marginTop: 8 } },
      h("button", { type: "button", style: buttonStyle, onClick: onCopy }, copied ? "Copied ✓" : "Copy LLM instructions"),
      h("span", { style: muted }, "Works with the same browser session or an API token.") 
    ),
    h("pre", { style: { ...mono, whiteSpace: "pre-wrap", marginTop: 10, padding: 10, border: "1px solid var(--border, #e4e4e7)", borderRadius: 6, maxHeight: 260, overflow: "auto", background: "var(--background, transparent)" } }, prompt)
  );
}

export function RouterSettingsPage({ context }) {
  const companyId = context?.companyId ?? null;
  const [pools, setPools] = useState([]);
  const [connections, setConnections] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [newStatus, setNewStatus] = useState(null);
  const [view, setView] = useState(() => {
    try { return localStorage.getItem("paperclip.router.view") || "guided"; }
    catch { return "guided"; }
  });

  function switchView(next) {
    setView(next);
    try { localStorage.setItem("paperclip.router.view", next); } catch {}
  }

  async function load() {
    if (!companyId) return;
    setLoading(true);
    try {
      const [poolBody, connectionBody] = await Promise.all([
        apiJson(`/api/companies/${companyId}/ai-connection-pools`),
        apiJson(`/api/companies/${companyId}/ai-connections`),
      ]);
      const poolList = (Array.isArray(poolBody) ? poolBody : poolBody?.pools || []).filter((pool) => pool.pluginKey === PLUGIN_KEY);
      const connectionList = (connectionBody?.connections || []).filter((connection) => connection && connection.id && connection.grantId);
      setPools(poolList);
      setConnections(connectionList);
      const nextDrafts = {};
      for (const pool of poolList) nextDrafts[pool.id] = clonePool(pool);
      setDrafts(nextDrafts);
      setError(null);
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [companyId]);

  function handleDraftChange(poolId, nextDraft, saved) {
    setDrafts((prev) => ({ ...prev, [poolId]: nextDraft }));
    if (saved) {
      setPools((prev) => prev.map((pool) => (pool.id === poolId ? { ...pool, ...nextDraft } : pool)));
    }
  }

  function handleSaved(poolId, nextDraft, saved) {
    setDrafts((prev) => ({ ...prev, [poolId]: nextDraft }));
    if (!saved) return;
    // Reload to pick up the new revision while keeping the UI simple.
    load();
  }

  async function removePool(pool) {
    if (!window.confirm(`Delete pool "${pool.name}"? Agents using it will lose their router binding.`)) return;
    try {
      await apiJson(`/api/companies/${companyId}/ai-connection-pools/${pool.id}`, {
        method: "DELETE",
        body: JSON.stringify({ expectedRevision: pool.revision }),
      });
      await load();
    } catch (err) {
      setError(err?.message || "Delete failed");
    }
  }

  async function createPool() {
    const connection = connections[0];
    if (!connection) {
      setNewStatus("No usable AI connection found.");
      return;
    }
    setNewStatus("Creating…");
    try {
      const saved = await apiJson(`/api/companies/${companyId}/ai-connection-pools`, {
        method: "POST",
        body: JSON.stringify({
          pluginKey: PLUGIN_KEY,
          config: {
            name: "Ordered failover pool",
            enabled: false,
            mode: "usage_aware",
            thresholdPercent: 85,
            members: [{
              id: crypto.randomUUID(),
              binding: bindingForConnection(connection),
              profile: defaultProfileForConnection(connection),
            }],
          },
        }),
      });
      setNewStatus("Created");
      await load();
      if (saved?.id) {
        setDrafts((prev) => ({ ...prev, [saved.id]: clonePool(saved) }));
      }
    } catch (err) {
      setNewStatus(err?.message || "Create failed");
    }
  }

  const tabs = h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
    h("button", { type: "button", style: { ...buttonStyle, fontWeight: view === "guided" ? 700 : 400, borderColor: view === "guided" ? "var(--foreground, #333)" : "var(--border, #888)" }, onClick: () => switchView("guided") }, "Guided setup"),
    h("button", { type: "button", style: { ...buttonStyle, fontWeight: view === "advanced" ? 700 : 400, borderColor: view === "advanced" ? "var(--foreground, #333)" : "var(--border, #888)" }, onClick: () => switchView("advanced") }, "Advanced settings")
  );

  return h("div", { style: { display: "grid", gap: 16, colorScheme: "inherit", color: "var(--foreground, inherit)" } },
    h("div", { style: { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" } },
      h("div", { style: { display: "grid", gap: 4 } },
        h("h2", { style: { margin: 0, fontSize: 16 } }, "Ordered Failover Router"),
        h("span", { style: muted }, view === "guided" ? "A short guided setup for choosing fallback accounts and retry rules." : "Configure the connection pool routing order, usage threshold, enabled state, and member profiles for this plugin.")
      ),
      tabs
    ),
    h(RouterLlmCard, { companyId, pools, connections }),
    loading ? h("div", { style: { ...box, ...muted } }, "Loading router pools…") : null,
    error ? h("div", { role: "alert", style: { ...box, borderColor: "var(--destructive, #b91c1c)", color: "var(--destructive, #b91c1c)" } }, `Router settings unavailable: ${error}`) : null,
    !loading && !error && view === "guided" ? h(RouterSetupWizard, { companyId, pools, connections, onSaved: load, onSwitchAdvanced: () => switchView("advanced") }) : null,
    !loading && !error && view === "advanced" ? h(React.Fragment, null,
      h("div", { style: { display: "grid", gap: 4 } },
        h("span", { style: muted }, "Pool priority is the member order below. For subscription members whose usage cannot be read, the router skips them instead of selecting blindly.")
      ),
      h(RouterPolicyPanel, { companyId }),
      h("div", { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
        h("button", { type: "button", style: buttonStyle, onClick: load, disabled: loading }, "Reload"),
        h("button", { type: "button", style: buttonStyle, onClick: createPool, disabled: loading || !connections.length }, "Create new pool"),
        h("span", { style: muted }, `${connections.length} available AI connection${connections.length === 1 ? "" : "s"}`),
        newStatus ? h("span", { style: muted }, newStatus) : null
      ),
      pools.length === 0 ? h("div", { style: { ...box, ...muted } }, "No ordered-failover pools exist for this company yet.") : null,
      ...pools.map((pool) =>
        h(PoolEditor, {
          key: pool.id,
          pool,
          draft: drafts[pool.id],
          connections,
          companyId,
          onSaved: handleSaved,
          onRemove: removePool,
        })
      )
    ) : null
  );
}
