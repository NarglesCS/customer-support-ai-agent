"use strict";

import assert from "node:assert/strict";
import test from "node:test";

import agentCore from "../../src/lib/support/agent-core.js";
import agentPolicies from "../../src/lib/support/agent-policies.js";
import agentValidation from "../../src/lib/support/agent-validation.js";

const {
  CONFIDENCE_THRESHOLD,
  VECTOR_DIMENSIONS,
  classifyRequestedAction,
  cosineSimilarity,
  embedText,
  getDemoCustomer,
  searchLocalPolicies,
  verifyPolicyGrounding,
} = agentPolicies;
const { runSupportAgent } = agentCore;
const { validateSupportAgentRequest } = agentValidation;

function createTools(overrides = {}) {
  return {
    async verifyIdentity(customerId) {
      const customer = getDemoCustomer(customerId);
      return {
        verified: Boolean(customer?.verified),
        displayName: customer?.displayName,
        businessName: customer?.businessName,
        workspaceRole: customer?.workspaceRole,
      };
    },
    async getSubscriptionTier(customerId) {
      const customer = getDemoCustomer(customerId);
      return { tier: customer.tier };
    },
    async getContractStatus(customerId) {
      const customer = getDemoCustomer(customerId);
      return {
        status: customer.contractStatus,
        renewalDate: customer.renewalDate,
      };
    },
    async simulateAction(_customerId, actionType) {
      return {
        label: actionType.replaceAll("_", " "),
        reference: "SIM-TEST-001",
      };
    },
    ...overrides,
  };
}

function createDependencies({ tools = createTools(), compose = null } = {}) {
  return {
    tools,
    compose,
    policyTools: agentPolicies,
    retrieve: async (query, tier) => ({
      documents: searchLocalPolicies(query, tier, 6),
      source: "Local vector index",
      warning: null,
    }),
    estimateCost: ({ inputTokens, outputTokens }) =>
      (inputTokens + outputTokens) / 1_000_000,
    model: compose ? "test-model" : "Local grounded demo",
  };
}

async function run(input, dependencies = createDependencies()) {
  const events = [];
  const result = await runSupportAgent(input, {
    ...dependencies,
    emit(event) {
      events.push(event);
    },
  });
  return { events, result };
}

test("local vector retrieval ranks matching guidance and enforces tier visibility", () => {
  const vector = embedText("change subscription plan");
  assert.equal(vector.length, VECTOR_DIMENSIONS);
  assert.ok(Math.abs(cosineSimilarity(vector, vector) - 1) < 0.0001);

  const matches = searchLocalPolicies("How do I change my plan?", "Team", 6);
  assert.ok(matches[0].score >= CONFIDENCE_THRESHOLD);
  assert.equal(verifyPolicyGrounding("How do I change my plan?", matches[0]).verified, true);

  const starterDocuments = searchLocalPolicies("Business support guide", "Starter", 10);
  assert.equal(
    starterDocuments.some((document) => document.id === "business-support-guide"),
    false,
  );
});

test("the orchestrator chains identity, tier, contract, grounding, and a simulated action", async () => {
  const { events, result } = await run({
    customerId: "demo-cedarline",
    history: [],
    message: "Can I change my subscription plan?",
    simulation: "none",
  });

  assert.equal(result.escalated, false);
  assert.match(result.answer, /recorded as a simulation for human review/i);
  assert.match(result.answer, /SIM-TEST-001/);
  assert.deepEqual(
    events
      .filter((event) => event.type === "tool" && event.status === "complete")
      .map((event) => event.tool),
    [
      "identity",
      "subscription",
      "contract",
      "policy_search",
      "grounding_check",
      "simulated_action",
    ],
  );
  assert.equal(
    getDemoCustomer("demo-cedarline").tier,
    "Team",
    "the simulated action must not mutate the sample account",
  );
});

test("unverified account-specific requests skip sensitive tools and escalate", async () => {
  const { events, result } = await run({
    customerId: "demo-unverified",
    history: [],
    message: "What is my contract renewal date?",
    simulation: "none",
  });

  assert.equal(result.escalated, true);
  assert.match(result.answer, /could not verify/i);
  assert.ok(
    events.some(
      (event) =>
        event.type === "tool" &&
        event.tool === "subscription" &&
        event.status === "skipped",
    ),
  );
});

test("low-confidence and sensitive questions are routed to human review", async () => {
  const outOfScope = await run({
    customerId: "demo-cedarline",
    history: [],
    message: "Can you recommend a hiking trail near the coast?",
    simulation: "none",
  });
  assert.equal(outOfScope.result.escalated, true);
  assert.equal(outOfScope.result.confidence < CONFIDENCE_THRESHOLD, true);

  const sensitive = await run({
    customerId: "demo-cedarline",
    history: [],
    message: "Can I send you my one-time code to reset access?",
    simulation: "none",
  });
  assert.equal(sensitive.result.escalated, true);
  assert.match(sensitive.result.answer, /authentication codes/i);
});

test("subscription lookup failures are visible and do not produce account-specific claims", async () => {
  const { events, result } = await run(
    {
      customerId: "demo-cedarline",
      history: [],
      message: "Which subscription tier is on this account?",
      simulation: "none",
    },
    createDependencies({
      tools: createTools({
        async getSubscriptionTier() {
          throw Object.assign(new Error("not available"), {
            code: "simulated_tool_failure",
          });
        },
      }),
    }),
  );

  assert.equal(result.escalated, true);
  assert.ok(
    events.some(
      (event) =>
        event.type === "tool" &&
        event.tool === "subscription" &&
        event.status === "failed",
    ),
  );
});

test("model timeouts fall back to grounded local text", async () => {
  const { events, result } = await run(
    {
      customerId: "demo-cedarline",
      history: [],
      message: "Can I change my subscription plan?",
      simulation: "none",
    },
    createDependencies({
      compose: async () => {
        throw Object.assign(new Error("timeout"), {
          code: "upstream_timeout",
        });
      },
    }),
  );

  assert.match(result.answer, /recorded as a simulation for human review/i);
  assert.equal(result.metrics.model, "Local grounded fallback");
  assert.ok(events.some((event) => event.type === "fallback"));
  assert.ok(events.some((event) => event.type === "delta"));
});

test("partial model streams are replaced with a complete local fallback on failure", async () => {
  const { events, result } = await run(
    {
      customerId: "demo-cedarline",
      history: [],
      message: "Can I change my subscription plan?",
      simulation: "none",
    },
    createDependencies({
      compose: async ({ onToken }) => {
        await onToken("Partial answer");
        throw Object.assign(new Error("rate limited"), {
          code: "upstream_rate_limited",
        });
      },
    }),
  );

  assert.match(result.answer, /recorded as a simulation for human review/i);
  assert.ok(events.some((event) => event.type === "replace" && event.text === ""));
  assert.equal(result.metrics.model, "Local grounded fallback");
});

test("request validation bounds input and limits failure simulation to local demos", () => {
  const valid = validateSupportAgentRequest({
    customerId: "demo-cedarline",
    message: "  How do I update billing?  ",
    history: [{ role: "user", content: "Earlier question" }],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.message, "How do I update billing?");

  assert.equal(
    validateSupportAgentRequest({
      customerId: "real-customer-id",
      message: "Hello",
    }).ok,
    false,
  );
  assert.equal(
    validateSupportAgentRequest({
      customerId: "demo-cedarline",
      message: "x".repeat(3001),
    }).ok,
    false,
  );
  assert.equal(
    validateSupportAgentRequest(
      {
        customerId: "demo-cedarline",
        message: "Hello",
        simulation: "llm_timeout",
      },
      { allowSimulation: false },
    ).ok,
    false,
  );
  assert.equal(
    validateSupportAgentRequest(
      {
        customerId: "demo-cedarline",
        message: "Hello",
        simulation: "llm_timeout",
      },
      { allowSimulation: true },
    ).ok,
    true,
  );
});

test("dangerous state changes are never directly applied by the sample tools", () => {
  assert.equal(classifyRequestedAction("Please cancel my plan"), "cancellation_request");
  assert.equal(classifyRequestedAction("Can you upgrade my subscription?"), "plan_change_request");
  assert.equal(classifyRequestedAction("I was charged twice; request a refund"), "refund_request");
  assert.equal(classifyRequestedAction("How do I find the help center?"), null);
});
