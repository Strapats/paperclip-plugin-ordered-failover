import test from "node:test";
import assert from "node:assert/strict";
import { routeAiConnection } from "../lib/route.js";
import manifest from "../lib/manifest.js";
import { pluginManifestV1Schema } from "/home/niclas-lindgren/.paperclip/cli/current/node_modules/@paperclipai/shared/dist/validators/plugin.js";

const NOW = "2026-12-17T12:00:00.000Z";
const inHours = (h) => new Date(Date.parse(NOW) + h * 3600_000).toISOString();

const limit = (over = {}) => ({
  id: "w", label: "5h window", scope: null, windowDurationSeconds: 18000, resetsAt: inHours(2),
  usedPercent: 10, remainingPercent: null, used: null, limit: null, remaining: null, unit: null,
  limitReached: null, allowed: null, ...over,
});
const usage = (limits, over = {}) => ({ status: "ok", limits, ...over });
const cand = (id, u, model = "m") => ({
  member: { id }, runtimeConfig: { model }, notes: [], ...(u ? { usage: u } : {}),
});
const req = (ids, candidates, over = {}) => ({
  now: NOW, pool: { thresholdPercent: 90 }, memberOrder: ids, candidates, ...over,
});

test("manifest passes the host's manifest schema", () => {
  assert.doesNotThrow(() => pluginManifestV1Schema.parse(manifest));
});

test("picks the first member in pool order when usage is fine", () => {
  const r = routeAiConnection(req(["a", "b"], [cand("b", usage([limit()])), cand("a", usage([limit()]))]));
  assert.deepEqual(r, { kind: "selected", memberId: "a" });
});

test("skips a member at or over the threshold and reports why", () => {
  const r = routeAiConnection(req(["a", "b"], [cand("a", usage([limit({ usedPercent: 90 })])), cand("b", usage([limit()]))]));
  assert.equal(r.kind, "selected");
  assert.equal(r.memberId, "b");
  assert.match(r.skipped.a, /90%/);
});

test("skips a member whose limit is reached or not allowed", () => {
  for (const flag of [{ limitReached: true }, { allowed: false }]) {
    const r = routeAiConnection(req(["a", "b"], [cand("a", usage([limit(flag)])), cand("b")]));
    assert.equal(r.memberId, "b");
  }
});

test("derives used percent from remaining percent", () => {
  const r = routeAiConnection(req(["a", "b"], [cand("a", usage([limit({ usedPercent: null, remainingPercent: 5 })])), cand("b")]));
  assert.equal(r.memberId, "b");
});

test("a window that already reset does not block", () => {
  const r = routeAiConnection(req(["a"], [cand("a", usage([limit({ usedPercent: 99, resetsAt: inHours(-1) })]))]));
  assert.equal(r.kind, "selected");
});

test("unknown usage fails open: missing, unsupported, errored, or empty", () => {
  for (const u of [undefined, { status: "unsupported", limits: [] }, { status: "error", limits: [] }, usage([])]) {
    assert.equal(routeAiConnection(req(["a", "b"], [cand("a", u), cand("b")])).memberId, "a");
  }
});

test("unknown usage is skipped for subscription-looking models but fails open for API models", () => {
  const r = routeAiConnection(req(["a", "b"], [cand("a", undefined, "claude-sonnet-4-6"), cand("b", undefined, "openrouter/qwen/qwen3.7-flash")]));
  assert.equal(r.kind, "selected");
  assert.equal(r.memberId, "b");
  assert.match(r.skipped.a, /subscription usage unavailable/);
  assert.equal(routeAiConnection(req(["a"], [cand("a", { status: "error", limits: [] }, "gpt-6-astra")])).kind, "exhausted");
  assert.equal(routeAiConnection(req(["a"], [cand("a", undefined, "m")])).kind, "selected");
  const apiGpt = cand("a", undefined, "gpt-6-astra");
  apiGpt.member.binding = { provider: "openai", method: "api_key", mode: "shared" };
  assert.equal(routeAiConnection(req(["a"], [apiGpt])).kind, "selected");
});

test("a model-scoped limit blocks only a matching model", () => {
  const scoped = usage([limit({ scope: "opus", usedPercent: 100 })]);
  assert.equal(routeAiConnection(req(["a"], [cand("a", scoped, "claude-sonnet")])).kind, "selected");
  assert.equal(routeAiConnection(req(["a"], [cand("a", scoped, "claude-opus-4")])).kind, "exhausted");
});

test("all blocked: exhausted, retry at the soonest reset", () => {
  const r = routeAiConnection(req(["a", "b"], [
    cand("a", usage([limit({ usedPercent: 95, resetsAt: inHours(5) })])),
    cand("b", usage([limit({ limitReached: true, resetsAt: inHours(3) })])),
  ]));
  assert.equal(r.kind, "exhausted");
  assert.equal(r.retryAt, inHours(3));
  assert.deepEqual(Object.keys(r.skipped).sort(), ["a", "b"]);
});

test("a member waits for ALL of its blocking windows to reset", () => {
  const r = routeAiConnection(req(["a"], [cand("a", usage([
    limit({ id: "5h", usedPercent: 95, resetsAt: inHours(1) }),
    limit({ id: "7d", usedPercent: 99, resetsAt: inHours(40) }),
  ]))]));
  assert.equal(r.retryAt, inHours(40));
});

test("unknown reset time caps the wait at 15 minutes", () => {
  const r = routeAiConnection(req(["a", "b"], [
    cand("a", usage([limit({ usedPercent: 95, resetsAt: null })])),
    cand("b", usage([limit({ usedPercent: 95, resetsAt: inHours(5) })])),
  ]));
  assert.equal(r.retryAt, new Date(Date.parse(NOW) + 15 * 60_000).toISOString());
});

test("a pinned task keeps its member even when that member is over limit", () => {
  const r = routeAiConnection(req(["a", "b"], [cand("a", usage([limit({ usedPercent: 99 })]))], { pinnedMemberId: "a" }));
  assert.deepEqual(r, { kind: "selected", memberId: "a" });
});

test("a pinned member that is no longer a candidate is unavailable", () => {
  assert.equal(routeAiConnection(req(["a", "b"], [cand("b")], { pinnedMemberId: "a" })).kind, "unavailable");
});

test("no candidates is unavailable, and ids outside memberOrder are still considered", () => {
  assert.equal(routeAiConnection(req(["a"], [])).kind, "unavailable");
  assert.equal(routeAiConnection(req([], [cand("z")])).memberId, "z");
});
