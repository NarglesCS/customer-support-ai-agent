"use strict";

const MAX_MESSAGE_LENGTH = 3000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_MESSAGE_LENGTH = 2000;
const CUSTOMER_IDS = new Set([
  "demo-cedarline",
  "demo-harbor",
  "demo-northstar",
  "demo-unverified",
]);
const FAILURE_SCENARIOS = new Set([
  "none",
  "tool_failure",
  "llm_timeout",
  "llm_rate_limit",
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateSupportAgentRequest(input, { allowSimulation = false } = {}) {
  if (!isRecord(input)) {
    return { ok: false, error: "The support request is invalid." };
  }

  const message =
    typeof input.message === "string" ? input.message.trim() : "";
  const customerId =
    typeof input.customerId === "string" ? input.customerId : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Enter a message of ${MAX_MESSAGE_LENGTH} characters or fewer.`,
    };
  }
  if (!CUSTOMER_IDS.has(customerId)) {
    return { ok: false, error: "Choose a valid sample customer." };
  }

  const history = input.history ?? [];
  if (
    !Array.isArray(history) ||
    history.length > MAX_HISTORY_ITEMS ||
    history.some(
      (item) =>
        !isRecord(item) ||
        !["user", "assistant"].includes(item.role) ||
        typeof item.content !== "string" ||
        item.content.length > MAX_HISTORY_MESSAGE_LENGTH,
    )
  ) {
    return { ok: false, error: "The conversation history is invalid." };
  }

  const simulation =
    typeof input.simulation === "string" ? input.simulation : "none";
  if (
    !FAILURE_SCENARIOS.has(simulation) ||
    (simulation !== "none" && !allowSimulation)
  ) {
    return { ok: false, error: "The selected demo scenario is unavailable." };
  }

  return {
    ok: true,
    value: {
      customerId,
      history: history.map(({ role, content }) => ({
        role,
        content: content.trim(),
      })),
      message,
      simulation,
    },
  };
}

module.exports = {
  MAX_HISTORY_ITEMS,
  MAX_HISTORY_MESSAGE_LENGTH,
  MAX_MESSAGE_LENGTH,
  validateSupportAgentRequest,
};
