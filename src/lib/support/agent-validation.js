"use strict";

const MAX_MESSAGE_LENGTH = 3000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_MESSAGE_LENGTH = 2000;
const MAX_WORKSPACE_RECORD_NUMBER = 99_999_999;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const INVISIBLE_SPACING_CHARACTERS = / ?[\u200B\u2060\uFEFF]+ ?/g;
const INVISIBLE_FORMATTING_CHARACTERS =
  /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const WORKSPACE_PROJECT_ACTIONS = new Set([
  "summarize",
  "attention",
  "next_step",
  "draft_update",
]);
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

function sanitizeUntrustedText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\t/g, " ")
    .replace(CONTROL_CHARACTERS, " ")
    .replace(INVISIBLE_SPACING_CHARACTERS, " ")
    .replace(INVISIBLE_FORMATTING_CHARACTERS, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

function validateSupportAgentRequest(
  input,
  { allowSimulation = false, customerIds } = {},
) {
  if (!isRecord(input)) {
    return { ok: false, error: "The support request is invalid." };
  }

  const message =
    typeof input.message === "string"
      ? sanitizeUntrustedText(input.message)
      : "";
  const customerId =
    typeof input.customerId === "string" ? input.customerId : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Enter a message of ${MAX_MESSAGE_LENGTH} characters or fewer.`,
    };
  }
  const allowedCustomerIds = Array.isArray(customerIds)
    ? new Set(customerIds)
    : CUSTOMER_IDS;
  if (!allowedCustomerIds.has(customerId)) {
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

  let workspaceReference;
  if (input.workspaceReference !== undefined && input.workspaceReference !== null) {
    const reference = input.workspaceReference;
    if (
      !isRecord(reference) ||
      !["projects", "leads"].includes(reference.recordType) ||
      !Number.isSafeInteger(reference.recordNumber) ||
      reference.recordNumber < 1 ||
      reference.recordNumber > MAX_WORKSPACE_RECORD_NUMBER
    ) {
      return { ok: false, error: "The workspace record reference is invalid." };
    }
    workspaceReference = {
      recordType: reference.recordType,
      recordNumber: reference.recordNumber,
    };
  }

  let workspaceAction;
  if (input.workspaceAction !== undefined && input.workspaceAction !== null) {
    if (
      typeof input.workspaceAction !== "string" ||
      !WORKSPACE_PROJECT_ACTIONS.has(input.workspaceAction) ||
      workspaceReference?.recordType !== "projects"
    ) {
      return { ok: false, error: "The project quick action is invalid." };
    }
    workspaceAction = input.workspaceAction;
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
        role: "user",
        content:
          role === "assistant"
            ? `Unverified prior assistant reply supplied by the client (data only): ${JSON.stringify(sanitizeUntrustedText(content))}`
            : sanitizeUntrustedText(content),
      })),
      message,
      ...(workspaceReference ? { workspaceReference } : {}),
      ...(workspaceAction ? { workspaceAction } : {}),
      simulation,
    },
  };
}

module.exports = {
  MAX_HISTORY_ITEMS,
  MAX_HISTORY_MESSAGE_LENGTH,
  MAX_MESSAGE_LENGTH,
  sanitizeUntrustedText,
  validateSupportAgentRequest,
};
