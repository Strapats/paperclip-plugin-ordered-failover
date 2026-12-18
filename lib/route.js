// Ordered-failover routing rule. Pure and dependency-free so it can be unit tested.
//
// The host authorizes candidates and (in "usage_aware" pools) attaches provider
// usage observations. This rule only picks one: the first member, in pool order,
// whose account is not at or past the pool's usage threshold.

export const DEFAULT_ROUTER_POLICY = Object.freeze({
  fallbackWaitSeconds: 15 * 60,
  skipUnavailableSubscriptions: true,
});

function normalizeRouterPolicy(value) {
  const policy = value && typeof value === "object" ? value : {};
  const seconds = Number(policy.fallbackWaitSeconds);
  return {
    fallbackWaitSeconds: Number.isFinite(seconds) && seconds >= 5 && seconds <= 86400 ? Math.round(seconds) : DEFAULT_ROUTER_POLICY.fallbackWaitSeconds,
    skipUnavailableSubscriptions: policy.skipUnavailableSubscriptions !== false,
  };
}

function usedPercentOf(limit) {
  if (typeof limit.usedPercent === "number") return limit.usedPercent;
  if (typeof limit.remainingPercent === "number") return 100 - limit.remainingPercent;
  return null;
}

/** Account-wide limits always apply; a named scope applies only to a matching model. */
function isSubscriptionModel(model) {
  const s = String(model || "").trim().toLowerCase();
  return /(^|\/)(claude|gpt)([-/]|$)/.test(s);
}

function isSubscriptionCandidate(candidate) {
  const method = candidate?.member?.binding?.method;
  if (method === "subscription") return true;
  if (method === "api_key") return false;
  return isSubscriptionModel(candidate?.runtimeConfig?.model);
}

function limitApplies(limit, model) {
  if (limit.scope == null) return true;
  const scope = String(limit.scope).toLowerCase();
  const name = typeof model === "string" ? model.toLowerCase() : "";
  return name !== "" && (name.includes(scope) || scope.includes(name));
}

function isBlocking(limit, thresholdPercent, nowMs) {
  const resetMs = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  // A window that has already reset no longer constrains the account.
  if (Number.isFinite(resetMs) && resetMs <= nowMs) return false;
  if (limit.limitReached === true || limit.allowed === false) return true;
  const used = usedPercentOf(limit);
  return used !== null && used >= thresholdPercent;
}

/**
 * @returns {{ blocked: false } | { blocked: true, reason: string, untilMs: number | null }}
 *   `untilMs` is when every blocking window has reset, or null when unknown.
 */
export function assessCandidate(candidate, thresholdPercent, nowMs, options = {}) {
  const usage = candidate.usage;
  // Without a usable observation, availability is unknown. Do not skip an account
  // on a guess: the provider reports its own limit if the run is then refused.
  if (!usage || usage.status !== "ok" || !Array.isArray(usage.limits)) {
    // Unknown usage normally fails open for API-key accounts. Subscription accounts
    // (Claude/GPT) must not be selected blindly when their quota probe is unavailable.
    if (isSubscriptionCandidate(candidate) && options.skipUnavailableSubscriptions !== false) {
      return { blocked: true, reason: "subscription usage unavailable", untilMs: null };
    }
    return { blocked: false };
  }

  const model = candidate.runtimeConfig?.model;
  const blocking = usage.limits.filter(
    (limit) => limitApplies(limit, model) && isBlocking(limit, thresholdPercent, nowMs),
  );
  if (blocking.length === 0) return { blocked: false };

  const resets = blocking.map((limit) => (limit.resetsAt ? Date.parse(limit.resetsAt) : NaN));
  const known = resets.every(Number.isFinite);
  const first = blocking[0];
  const used = usedPercentOf(first);
  const reason =
    first.limitReached === true || first.allowed === false
      ? `${first.label || "usage limit"} reached`
      : `${first.label || "usage limit"} at ${Math.round(used)}% (threshold ${thresholdPercent}%)`;
  return { blocked: true, reason, untilMs: known ? Math.max(...resets) : null };
}

/** @param {import("@paperclipai/shared").AiConnectionRouterRequest} request */
export function routeAiConnection(request, policyInput) {
  const policy = normalizeRouterPolicy(policyInput);
  const fallbackWaitMs = policy.fallbackWaitSeconds * 1000;
  const nowMs = Number.isFinite(Date.parse(request.now)) ? Date.parse(request.now) : Date.now();
  const threshold = request.pool?.thresholdPercent ?? 90;
  const byId = new Map(request.candidates.map((candidate) => [candidate.member.id, candidate]));

  // A task already pinned to a member stays on it, whatever its current usage:
  // the host only allows the pinned member and rejects any other answer.
  if (request.pinnedMemberId) {
    return byId.has(request.pinnedMemberId)
      ? { kind: "selected", memberId: request.pinnedMemberId }
      : { kind: "unavailable", skipped: { [request.pinnedMemberId]: "pinned member is not available" } };
  }

  // Pool order is priority. Fall back to candidate order for ids the host omitted.
  const order = [...new Set([...(request.memberOrder ?? []), ...byId.keys()])].filter((id) => byId.has(id));
  if (order.length === 0) return { kind: "unavailable", skipped: {} };

  const skipped = {};
  const untils = [];
  for (const id of order) {
    const verdict = assessCandidate(byId.get(id), threshold, nowMs, { skipUnavailableSubscriptions: policy.skipUnavailableSubscriptions });
    if (!verdict.blocked) {
      return { kind: "selected", memberId: id, ...(Object.keys(skipped).length ? { skipped } : {}) };
    }
    skipped[id] = verdict.reason;
    untils.push(verdict.untilMs);
  }

  // Every account is over its limit. Retry when the soonest one resets. A member
  // with no known reset time may free up at any moment, so it caps the wait.
  const times = untils.map((value) => (value === null ? nowMs + fallbackWaitMs : value));
  const soonest = Math.min(...times);
  return { kind: "exhausted", retryAt: new Date(Math.max(soonest, nowMs + 1000)).toISOString(), skipped };
}
