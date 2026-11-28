"use strict";

function rounded(value, digits = 3) {
  return Number.isFinite(value)
    ? Number(value.toFixed(digits))
    : 0;
}

function summarizeToolResult(name, value) {
  if (!value) return "Completed.";
  if (name === "identity") {
    return value.verified
      ? `Verified synthetic profile for ${value.displayName}.`
      : "Sample identity could not be verified.";
  }
  if (name === "subscription") return `Tier verified: ${value.tier}.`;
  if (name === "contract") {
    return `Contract status verified: ${value.status}.`;
  }
  if (name === "policy_search") {
    return `${value.documents.length} policy matches from ${value.source}.`;
  }
  if (name === "grounding_check") {
    return value.verified
      ? `Verified against ${(value.matchedTerms ?? []).join(", ")}.`
      : "No sufficiently relevant policy match.";
  }
  if (name === "simulated_action") {
    return `Prepared ${value.label.toLowerCase()} ${value.reference} for human review.`;
  }
  return "Completed.";
}

function makeToolEvent(step) {
  return {
    type: "tool",
    tool: step.tool,
    status: step.status,
    label: step.label,
    summary: step.summary,
    latencyMs: step.latencyMs ?? 0,
  };
}

async function runSupportAgent(input, dependencies) {
  const {
    customerId,
    history = [],
    message,
    signal,
    simulation = "none",
  } = input;
  const {
    compose,
    emit = () => {},
    now = Date.now,
    retrieve,
    policyTools,
    tools,
    estimateCost = () => 0,
    model = "Local grounded demo",
  } = dependencies;
  const {
    CONFIDENCE_THRESHOLD,
    classifyRequestedAction,
    estimateTokens,
    formatLocalAnswer,
    isSensitiveRequest,
    verifyPolicyGrounding,
  } = policyTools;
  const startedAt = now();
  const toolTrace = [];

  const publish = async (event) => {
    if (!signal?.aborted) await emit(event);
  };

  const runStep = async (tool, label, operation) => {
    const stepStartedAt = now();
    await publish(makeToolEvent({ tool, status: "running", label }));
    try {
      const value = await operation();
      const step = {
        tool,
        status: "complete",
        label,
        summary: summarizeToolResult(tool, value),
        latencyMs: Math.max(0, now() - stepStartedAt),
      };
      toolTrace.push(step);
      await publish(makeToolEvent(step));
      return { ok: true, value };
    } catch (error) {
      if (signal?.aborted) return { ok: false, aborted: true };
      const code =
        typeof error?.code === "string" ? error.code : "tool_unavailable";
      const step = {
        tool,
        status: "failed",
        label,
        summary: "This check is temporarily unavailable.",
        latencyMs: Math.max(0, now() - stepStartedAt),
        errorCode: code,
      };
      toolTrace.push(step);
      await publish(makeToolEvent(step));
      return { ok: false, errorCode: code };
    }
  };

  const skipStep = async (tool, label, summary) => {
    const step = { tool, status: "skipped", label, summary, latencyMs: 0 };
    toolTrace.push(step);
    await publish(makeToolEvent(step));
  };

  await publish({
    type: "status",
    message: "Verifying the selected sample identity",
  });
  const identityResult = await runStep(
    "identity",
    "Verify sample identity",
    () => tools.verifyIdentity(customerId, { simulation, signal }),
  );
  if (identityResult.aborted) return { aborted: true };
  const identity = identityResult.ok ? identityResult.value : null;

  let subscription = null;
  let contract = null;
  let subscriptionError = null;
  let contractError = null;
  if (identity?.verified) {
    await publish({
      type: "status",
      message: "Checking subscription tier and contract status",
    });
    const subscriptionResult = await runStep(
      "subscription",
      "Check subscription tier",
      () => tools.getSubscriptionTier(customerId, { signal }),
    );
    if (subscriptionResult.aborted) return { aborted: true };
    subscription = subscriptionResult.ok ? subscriptionResult.value : null;
    subscriptionError = subscriptionResult.errorCode ?? null;

    const contractResult = await runStep(
      "contract",
      "Check contract status",
      () => tools.getContractStatus(customerId, { signal }),
    );
    if (contractResult.aborted) return { aborted: true };
    contract = contractResult.ok ? contractResult.value : null;
    contractError = contractResult.errorCode ?? null;
  } else {
    await skipStep(
      "subscription",
      "Check subscription tier",
      "Requires a verified sample identity.",
    );
    await skipStep(
      "contract",
      "Check contract status",
      "Requires a verified sample identity.",
    );
  }

  await publish({
    type: "status",
    message: "Retrieving tier-appropriate support guidance",
  });
  const retrievalResult = await runStep(
    "policy_search",
    "Search support policy index",
    () => retrieve(message, subscription?.tier ?? null, { signal }),
  );
  if (retrievalResult.aborted) return { aborted: true };
  const retrieval = retrievalResult.ok
    ? retrievalResult.value
    : { documents: [], source: "unavailable", warning: "retrieval_unavailable" };
  const documents = Array.isArray(retrieval.documents)
    ? retrieval.documents
    : [];
  const topPolicy = documents[0] ?? null;
  const confidence = rounded(
    Math.max(
      0,
      Math.min(1, Number(topPolicy?.score) || 0),
    ),
  );
  const grounding = await runStep(
    "grounding_check",
    "Verify answer against policy",
    async () => verifyPolicyGrounding(message, topPolicy),
  );
  if (grounding.aborted) return { aborted: true };
  const isGrounded = grounding.ok && grounding.value.verified;

  const requestedAction = classifyRequestedAction(message);
  let action = null;
  let actionError = false;
  const actionPermitted =
    Boolean(identity?.verified) &&
    identity.workspaceRole === "owner" &&
    Boolean(subscription) &&
    Boolean(contract) &&
    contract.status === "active";
  if (!requestedAction) {
    await skipStep(
      "simulated_action",
      "Simulate requested account action",
      "No account action was requested.",
    );
  } else if (!actionPermitted) {
    actionError = true;
    await skipStep(
      "simulated_action",
      "Simulate requested account action",
      "Requires verified identity, subscription, and an active contract.",
    );
  } else {
    await publish({
      type: "status",
      message: "Preparing a non-persistent action simulation",
    });
    const actionResult = await runStep(
      "simulated_action",
      "Simulate requested account action",
      () =>
        tools.simulateAction(customerId, requestedAction, {
          simulation,
          signal,
        }),
    );
    if (actionResult.aborted) return { aborted: true };
    action = actionResult.ok ? actionResult.value : null;
    actionError = !actionResult.ok;
  }

  const accountSpecific =
    /\b(my|our|account|subscription|plan|billing|contract|renewal|payment|refund|cancel)\b/i.test(
      message,
    );
  const sensitive = isSensitiveRequest(message);
  const escalationRequired =
    sensitive ||
    !isGrounded ||
    confidence < CONFIDENCE_THRESHOLD ||
    (accountSpecific && !identity?.verified) ||
    (/\b(plan|subscription|tier)\b/i.test(message) &&
      Boolean(subscriptionError)) ||
    (/\b(contract|renewal|renew)\b/i.test(message) &&
      Boolean(contractError)) ||
    (Boolean(requestedAction) &&
      (!actionPermitted || actionError)) ||
    (Boolean(requestedAction) &&
      ["refund_request", "cancellation_request"].includes(requestedAction));

  const trace = {
    confidence,
    confidenceThreshold: CONFIDENCE_THRESHOLD,
    escalated: escalationRequired,
    grounding: {
      verified: isGrounded,
      matchedTerms: grounding.ok ? grounding.value.matchedTerms : [],
    },
    model,
    policySource: retrieval.source ?? "local",
    promptTrace: [
      "Use retrieved support policies as the source of truth.",
      "Never claim a simulated action changed a real account.",
      "Escalate low-confidence, sensitive, or contract-dependent requests.",
    ],
    retrievedDocuments: documents.map((document) => ({
      id: document.id,
      title: document.title,
      score: rounded(Number(document.score) || 0),
    })),
    toolSteps: toolTrace,
    warning: retrieval.warning ?? null,
  };
  await publish({ type: "trace", trace });

  const context = {
    action,
    contract,
    identity,
    message,
    policy: topPolicy,
    subscription,
    grounded: isGrounded,
    escalated: escalationRequired,
    actionError,
    confidence,
    history,
    documents,
  };
  const localAnswer = formatLocalAnswer(context);
  let answer = localAnswer;
  let modelUsage = null;
  let actualModel = model;
  let emittedProviderText = false;

  await publish({
    type: "status",
    message: escalationRequired
      ? "Preparing a safe handoff"
      : "Composing a policy-grounded response",
  });

  if (compose && !escalationRequired) {
    try {
      const completion = await compose({
        ...context,
        onToken: async (text) => {
          if (!text || signal?.aborted) return;
          emittedProviderText = true;
          await publish({ type: "delta", text });
        },
        signal,
      });
      if (signal?.aborted) return { aborted: true };
      answer = completion.text;
      modelUsage = completion.usage ?? null;
      actualModel = completion.model ?? model;
    } catch (error) {
      if (signal?.aborted) return { aborted: true };
      await publish({
        type: "fallback",
        reason:
          typeof error?.code === "string"
            ? error.code
            : "provider_unavailable",
        message:
          "The language service is unavailable. Responding from verified local policy guidance.",
      });
      if (emittedProviderText) await publish({ type: "replace", text: "" });
      answer = localAnswer;
      actualModel = "Local grounded fallback";
      modelUsage = null;
    }
  }

  if (!emittedProviderText || actualModel.startsWith("Local")) {
    for (let offset = 0; offset < answer.length; offset += 36) {
      if (signal?.aborted) return { aborted: true };
      await publish({ type: "delta", text: answer.slice(offset, offset + 36) });
    }
  }

  const promptText = [
    message,
    ...history.map((item) => item.content),
    ...documents.map((document) => document.content),
  ].join("\n");
  const inputTokens =
    Number.isInteger(modelUsage?.promptTokens) && modelUsage.promptTokens >= 0
      ? modelUsage.promptTokens
      : estimateTokens(promptText);
  const outputTokens =
    Number.isInteger(modelUsage?.completionTokens) &&
    modelUsage.completionTokens >= 0
      ? modelUsage.completionTokens
      : estimateTokens(answer);
  const estimatedCostUsd =
    actualModel.startsWith("Local")
      ? 0
      : estimateCost({ inputTokens, outputTokens });
  const metrics = {
    estimatedCostUsd:
      Number.isFinite(estimatedCostUsd) && estimatedCostUsd >= 0
        ? rounded(estimatedCostUsd, 6)
        : null,
    inputTokens,
    latencyMs: Math.max(0, now() - startedAt),
    model: actualModel,
    outputTokens,
  };

  await publish({
    type: "done",
    answer,
    escalated: escalationRequired,
    confidence,
    metrics,
  });
  return { answer, escalated: escalationRequired, confidence, metrics };
}

module.exports = { runSupportAgent };
