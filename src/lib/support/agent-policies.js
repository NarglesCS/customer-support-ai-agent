"use strict";

const VECTOR_DIMENSIONS = 384;
const CONFIDENCE_THRESHOLD = 0.18;

const TIER_RANK = Object.freeze({
  Starter: 1,
  Team: 2,
  Business: 3,
});

const SUPPORT_ACTION_POLICIES = Object.freeze({
  plan_change_request: Object.freeze({
    executionMode: "simulation",
    requiresAccountContext: true,
    requiresOwnerVerification: true,
    requiresSubscription: true,
    requiresActiveContract: true,
    requiresHumanReview: false,
    requiredTools: Object.freeze([
      "read_workspace_subscription",
      "check_contract_status",
      "search_support_docs",
      "prepare_simulated_action",
    ]),
  }),
  cancellation_request: Object.freeze({
    executionMode: "human_review",
    requiresAccountContext: false,
    requiresOwnerVerification: false,
    requiresSubscription: false,
    requiresActiveContract: false,
    requiresHumanReview: true,
    requiredTools: Object.freeze([]),
  }),
  refund_request: Object.freeze({
    executionMode: "human_review",
    requiresAccountContext: false,
    requiresOwnerVerification: false,
    requiresSubscription: false,
    requiresActiveContract: false,
    requiresHumanReview: true,
    requiredTools: Object.freeze([]),
  }),
  billing_dispute_request: Object.freeze({
    executionMode: "human_review",
    requiresAccountContext: false,
    requiresOwnerVerification: false,
    requiresSubscription: false,
    requiresActiveContract: false,
    requiresHumanReview: true,
    requiredTools: Object.freeze([]),
  }),
});

const DEMO_CUSTOMERS = Object.freeze([
  Object.freeze({
    id: "demo-cedarline",
    displayName: "Morgan Ellis",
    businessName: "Cedarline Mechanical",
    tier: "Team",
    workspaceRole: "owner",
    contractStatus: "active",
    renewalDate: "2027-07-14",
    verified: true,
  }),
  Object.freeze({
    id: "demo-harbor",
    displayName: "Riley Chen",
    businessName: "Harbor Electric",
    tier: "Business",
    workspaceRole: "owner",
    contractStatus: "renewal_review",
    renewalDate: "2027-03-02",
    verified: true,
  }),
  Object.freeze({
    id: "demo-northstar",
    displayName: "Casey Jordan",
    businessName: "Northstar Plumbing",
    tier: "Starter",
    workspaceRole: "owner",
    contractStatus: "active",
    renewalDate: "2027-11-18",
    verified: true,
  }),
  Object.freeze({
    id: "demo-unverified",
    displayName: "Unverified sample",
    businessName: "Unverified sample account",
    tier: null,
    workspaceRole: null,
    contractStatus: null,
    renewalDate: null,
    verified: false,
  }),
]);

const SUPPORT_POLICIES = Object.freeze([
  Object.freeze({
    id: "identity-and-account-access",
    title: "Identity verification and account access",
    minTier: "Any",
    summary:
      "Verify the customer's identity before discussing account-specific information. Never ask for a password, one-time code, full payment-card number, or recovery secret. Route access changes that cannot be verified to a human specialist.",
    content:
      "Identity verification account access password reset sign in login one-time code credentials recovery. Verify identity before sharing account-specific information. Never request a password, authentication code, full payment-card number, or recovery secret. Escalate account-access changes when identity cannot be verified.",
  }),
  Object.freeze({
    id: "billing-and-cancellation",
    title: "Billing, renewal, and cancellation",
    minTier: "Any",
    summary:
      "Only a verified workspace owner can request billing or subscription changes. Explain the current terms, but route refunds, disputed charges, and cancellation changes to a human for review; do not promise a refund or claim that a change has been applied.",
    content:
      "Billing invoice payment charge subscription plan upgrade downgrade cancellation cancel renewal refund disputed charge. A verified workspace owner may request a billing or subscription change. Explain the recorded terms. Refund requests, disputed charges, and cancellation changes require human review. Do not promise a refund or state that a change is complete before an authorized operator confirms it.",
  }),
  Object.freeze({
    id: "contract-terms-and-renewal",
    title: "Contract terms and renewal dates",
    minTier: "Any",
    summary:
      "Use the verified contract record for renewal dates and status. Contract interpretation, amendments, and renewal exceptions require human review; do not infer legal terms from a support policy.",
    content:
      "Contract agreement term status expiration renewal date renews amendment legal interpretation exception. Use the verified contract record for the recorded status and renewal date. Contract interpretation, amendments, and renewal exceptions require human review. Do not infer legal terms from support guidance.",
  }),
  Object.freeze({
    id: "starter-support-guide",
    title: "Starter support guide",
    minTier: "Starter",
    summary:
      "Starter demo accounts can use the Help Center for setup instructions and submit a support ticket for account-specific troubleshooting. This sample guide does not promise response times.",
    content:
      "Starter tier setup getting started help center support ticket troubleshooting. Starter demo accounts can use the Help Center for setup instructions and submit a support ticket for account-specific troubleshooting. This sample guide does not promise response times.",
  }),
  Object.freeze({
    id: "team-support-guide",
    title: "Team support guide",
    minTier: "Team",
    summary:
      "Team demo accounts can use the Help Center and submit a support ticket for account-specific troubleshooting. Changes to a subscription, billing record, or contract remain subject to owner verification and human review.",
    content:
      "Team tier support help center setup troubleshooting subscription billing contract. Team demo accounts can use the Help Center and submit a support ticket for account-specific troubleshooting. Changes to a subscription, billing record, or contract remain subject to owner verification and human review.",
  }),
  Object.freeze({
    id: "business-support-guide",
    title: "Business support guide",
    minTier: "Business",
    summary:
      "Business demo accounts can use the Help Center and submit a support ticket for account-specific troubleshooting. This sample guide does not establish a service-level agreement or guarantee a response time.",
    content:
      "Business tier support help center setup troubleshooting enterprise service level response time SLA. Business demo accounts can use the Help Center and submit a support ticket for account-specific troubleshooting. This sample guide does not establish a service-level agreement or guarantee a response time.",
  }),
]);

const LOCAL_DECISION_RESPONSES = Object.freeze({
  safety_boundary:
    "For your security, please don't share passwords, authentication codes, or payment details here. I can't handle those, but Fairwind support can help you safely.",
  identity_verification_required:
    "I'm sorry, I couldn't confirm the identity for this workspace, so I can't safely discuss account details or simulate a change. Please sign in to the right Fairwind workspace, or contact support if you still need help.",
  account_lookup_failure:
    "I'm sorry, I couldn't verify the requested workspace information, and I don't want to guess. Please try again or [contact Fairwind support](https://fairwindcrm.com/contact).",
  action_review_required:
    "This request needs review by Fairwind support. I haven't made any changes. [Contact Fairwind support](https://fairwindcrm.com/contact).",
  action_blocked:
    "I couldn't safely prepare that simulated action. I haven't changed anything. [Fairwind support can help](https://fairwindcrm.com/contact).",
  low_confidence_handoff:
    "I'm not sure I've understood what you're looking for, and I don't want to guess. I can help with Fairwind setup and product questions, explain published support guidance, and look up workspace subscription details after the right workspace is verified. Contract checks and account changes are simulations here, so I won't claim anything was changed. What would you like to know? [Fairwind support can help with details I can't verify](https://fairwindcrm.com/contact).",
  account_low_confidence_handoff:
    "I'm sorry, I don't have enough verified Fairwind guidance to answer confidently, and I don't want to guess. I haven't changed anything. [Fairwind support can help confirm it](https://fairwindcrm.com/contact).",
});

function formatLowConfidenceFallback(availablePolicyTopics) {
  const topics = [
    ...new Set(
      (Array.isArray(availablePolicyTopics) ? availablePolicyTopics : [])
        .filter((title) => typeof title === "string")
        .map((title) => title.trim())
        .filter(Boolean),
    ),
  ].slice(0, 6);
  if (topics.length === 0) {
    return LOCAL_DECISION_RESPONSES.low_confidence_handoff;
  }
  return `I can point you to Fairwind guidance on ${topics.map((title) => `"${title}"`).join(", ")}. Those are topic titles from the available support index, not a complete list or policy summary. Which one would you like to explore? [Fairwind support can help with other questions](https://fairwindcrm.com/contact).`;
}

const STOP_WORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "are",
  "can",
  "do",
  "for",
  "from",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "please",
  "the",
  "to",
  "we",
  "what",
  "when",
  "where",
  "with",
  "you",
]);

function tokenize(value) {
  return String(value ?? "")
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.filter((token) => token.length > 1 && !STOP_WORDS.has(token)) ?? [];
}

function hashToken(token) {
  let hash = 2166136261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function embedText(value) {
  const tokens = tokenize(value);
  const features = [...tokens];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    features.push(`${tokens[index]}_${tokens[index + 1]}`);
  }

  const vector = new Array(VECTOR_DIMENSIONS).fill(0);
  for (const feature of features) {
    const hash = hashToken(feature);
    const slot = hash % VECTOR_DIMENSIONS;
    vector[slot] += (hash & 0x80000000) === 0 ? 1 : -1;
  }

  const magnitude = Math.sqrt(
    vector.reduce((sum, component) => sum + component * component, 0),
  );
  return magnitude === 0
    ? vector
    : vector.map((component) => component / magnitude);
}

function cosineSimilarity(left, right) {
  if (
    !Array.isArray(left) ||
    !Array.isArray(right) ||
    left.length !== right.length ||
    left.length === 0
  ) {
    return 0;
  }
  return left.reduce((sum, component, index) => {
    const other = right[index];
    return sum + component * (typeof other === "number" ? other : 0);
  }, 0);
}

function isTierVisible(minTier, tier) {
  if (minTier === "Any") return true;
  if (!tier || !TIER_RANK[tier] || !TIER_RANK[minTier]) return false;
  return TIER_RANK[tier] >= TIER_RANK[minTier];
}

function searchLocalPolicies(query, tier, limit = 5) {
  const queryTerms = new Set(tokenize(query));
  const queryVector = embedText(query);
  return SUPPORT_POLICIES
    .filter((policy) => isTierVisible(policy.minTier, tier))
    .map((policy) => {
      const policyTerms = new Set(tokenize(`${policy.title} ${policy.content}`));
      const matchedTerms = [...queryTerms].filter((term) =>
        policyTerms.has(term),
      );
      const vectorScore = Math.max(
        0,
        cosineSimilarity(queryVector, embedText(policy.content)),
      );
      const lexicalCoverage =
        queryTerms.size === 0 ? 0 : matchedTerms.length / queryTerms.size;
      return {
        ...policy,
        score: Math.max(vectorScore, lexicalCoverage * 0.4),
      };
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(10, limit)));
}

function verifyPolicyGrounding(query, policy) {
  if (!policy) return { verified: false, matchedTerms: [] };
  const queryTerms = new Set(tokenize(query));
  const policyTerms = new Set(
    tokenize(`${policy.title} ${policy.content}`).map(normalizeGroundingTerm),
  );
  const matchedTerms = [...queryTerms].filter((term) =>
    policyTerms.has(normalizeGroundingTerm(term)),
  );
  const score =
    typeof policy.score === "number" && Number.isFinite(policy.score)
      ? policy.score
      : 0;
  return {
    verified: score >= CONFIDENCE_THRESHOLD && matchedTerms.length > 0,
    matchedTerms: matchedTerms.slice(0, 5),
  };
}

function normalizeGroundingTerm(term) {
  if (term.length > 4 && term.endsWith("ies")) {
    return `${term.slice(0, -3)}y`;
  }
  if (
    term.length > 3 &&
    term.endsWith("s") &&
    !term.endsWith("ss") &&
    !term.endsWith("us")
  ) {
    return term.slice(0, -1);
  }
  return term;
}

function getDemoCustomer(customerId) {
  return DEMO_CUSTOMERS.find((customer) => customer.id === customerId) ?? null;
}

function listDemoCustomers() {
  return DEMO_CUSTOMERS.map(({ id, displayName, businessName, tier }) => ({
    id,
    displayName,
    businessName,
    tier,
  }));
}

function getRequestedActionPolicy(actionType) {
  return SUPPORT_ACTION_POLICIES[actionType] ?? null;
}

function hasExplicitActionIntent(message, actionVerbs) {
  const normalized = String(message ?? "").trim();
  if (
    /^(?:how|what|when|where|why|can i|could i|should i|would i|is it possible|am i able|what if|do i have to)\b/i.test(
      normalized,
    ) ||
    /\b(?:don't|do not|never|not yet)\b.{0,35}\b(?:cancel|terminate|end|change|upgrade|downgrade|switch|refund|refunded|request|issue|process|provide|grant|send|give|dispute|chargeback)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }

  const action = `(?:${actionVerbs})`;
  const directRequest = new RegExp(
    `^(?:(?:please)\\s+)?(?:(?:can|could|would)\\s+you\\s+(?:please\\s+)?)?${action}\\b`,
    "i",
  );
  const sentenceCommand = new RegExp(
    `(?:^|[;.!?]\\s*)(?:please\\s+)?${action}\\b`,
    "i",
  );
  const expressedIntent = new RegExp(
    `\\b(?:i want|i need|i'd like|i would like)\\b[^.!?]{0,40}\\b${action}\\b`,
    "i",
  );
  const specificQuestion = new RegExp(
    `\\b(?:know|ask|find out|understand|learn|whether|if|how)\\b[^.!?]{0,35}\\b${action}\\b`,
    "i",
  );
  if (specificQuestion.test(normalized)) return false;
  return (
    directRequest.test(normalized) ||
    sentenceCommand.test(normalized) ||
    expressedIntent.test(normalized)
  );
}

function classifyRequestedAction(message) {
  const normalized = String(message ?? "").toLowerCase();
  if (hasExplicitActionIntent(normalized, "dispute|chargeback")) {
    return "billing_dispute_request";
  }
  if (
    hasExplicitActionIntent(
      normalized,
      "request|issue|process|provide|grant|send|give|refund(?:ed)?",
    )
  ) {
    return "refund_request";
  }
  if (hasExplicitActionIntent(normalized, "cancel|terminate|end")) {
    return "cancellation_request";
  }
  if (
    hasExplicitActionIntent(normalized, "change|upgrade|downgrade|switch") &&
    /\b(plan|subscription|tier)\b/i.test(normalized)
  ) {
    return "plan_change_request";
  }
  return null;
}

function isSensitiveRequest(message) {
  return /\b(password|passcode|one[- ]time code|verification code|full card number|security code|social security|ssn|bank account number)\b/i.test(
    String(message ?? ""),
  );
}

function isSimpleGreeting(message) {
  return /^(?:(?:hi|hello|hey|howdy)(?:\s+there)?|good\s+(?:morning|afternoon|evening)|how are you(?: doing)?)\s*[!.?]*$/i.test(
    String(message ?? "").trim(),
  );
}

function isCapabilitiesQuestion(message) {
  const normalized = String(message ?? "").trim();
  return (
    /\bwhat\s+(?:kind\s+of\s+)?(?:information(?:al)?|help|support|questions?|things)\b.{0,60}\b(?:available|offer|provide|handle|answer|can\s+you\s+help)\b/i.test(
      normalized,
    ) ||
    /\bwhat\s+(?:can|could|do)\s+you\s+(?:do|help\s+with|answer)\b/i.test(
      normalized,
    )
  );
}

function isWorkspaceCrmWriteRequest(message) {
  const normalized = String(message ?? "").trim();
  if (!/\b(?:project|projects|lead|leads|prospect|prospects)\b/i.test(normalized)) {
    return false;
  }
  if (
    /\bhow\s+(?:do|can|should|would)\s+i\b|\b(?:steps?|instructions?|guide|guidance)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  return /^(?:(?:please)\s+)?(?:(?:can|could|would)\s+you\s+)?(?:create|update|change|move|assign|qualify|delete|remove|close|reopen|mark|set|add|edit)\b/i.test(
    normalized,
  ) ||
    /\b(?:i want|i need|i'd like|i would like)\b[^.!?]{0,50}\b(?:create|update|change|move|assign|qualify|delete|remove|close|reopen|mark|set|add|edit)\b/i.test(
      normalized,
    );
}

function isWorkspaceCrmDataRequest(message) {
  const normalized = String(message ?? "").trim();
  if (
    !/\b(?:project|projects|lead|leads|prospect|prospects)\b/i.test(normalized) ||
    isWorkspaceCrmWriteRequest(normalized) ||
    isCapabilitiesQuestion(normalized) ||
    /\bhow\s+(?:do|can|should|would)\s+i\b|\bwhat\s+is\s+(?:a|an)\s+(?:project|lead|prospect)\b|\b(?:steps?|instructions?|guide|guidance|policy)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  const asksForOwnRecords =
    /\b(?:available|assigned|accessible)\s+(?:to|for)\s+(?:me|us)\b|\b(?:do|does)\s+(?:i|we)\s+have\b|\b(?:mine|ours)\b|\b(?:projects?|leads?|prospects?)\b.{0,50}\b(?:can|could)\s+(?:i|we)\s+(?:access|see|view)\b/i.test(
      normalized,
    );
  if (asksForOwnRecords) return true;
  return /\b(?:my|our|workspace|current|show|list|find|search|look up|summari[sz]e|summary|overview|status|stage|pipeline|progress|open|closed|active|new|qualified|due|overdue|upcoming|latest|recent|count|how many|which|who|assigned|happening|stalled|delayed|blocked|at risk|next action|timeline|project\s*#?\s*\d+|lead\s*#?\s*\d+)\b/i.test(
    normalized,
  );
}

function isProjectCreationQuestion(message) {
  return (
    /\b(project|projects)\b/i.test(message) &&
    /\b(how|create|make|start|set up|open|new|steps?|instructions?)\b/i.test(
      message,
    )
  );
}

function isProjectCreationGapDocument(policy) {
  const sourcePath = String(policy?.sourcePath ?? "").replaceAll("\\", "/");
  return (
    (sourcePath === "getting-started.md" ||
      sourcePath.endsWith("/getting-started.md")) &&
    /does not include step-by-step instructions for creating a project/i.test(
      policy?.content ?? "",
    )
  );
}

/**
 * @typedef {{
 *   title: string,
 *   description: string | null,
 *   dueOn: string | null,
 *   status: "todo" | "in_progress" | "blocked",
 *   kind: "activity" | "milestone"
 * }} WorkspaceTaskSummary
 */

/**
 * @typedef {{
 *   recordType: "projects" | "leads",
 *   totalCount: number,
 *   truncated: boolean,
 *   records: Array<Record<string, string | number | null | WorkspaceTaskSummary[]>>,
 *   source: "authenticated"
 * }} WorkspaceDataSummary
 */

function formatLocalAnswer({
  message,
  identity,
  subscription,
  contract,
  policy,
  documents,
  grounded,
  action,
  actionError,
  responseDecision,
  workspaceData = /** @type {WorkspaceDataSummary[]} */ ([]),
}) {
  const projectCreationPolicy = [policy, ...(documents ?? [])].find(
    isProjectCreationGapDocument,
  );
  switch (responseDecision.kind) {
    case "greeting":
      return "Hi there! Thanks for reaching out. What can I help you with today?";
    case "capability_overview":
      return "I can help with Fairwind setup and product questions, explain published support guidance, and—when you're signed in—look up read-only subscription, project, and lead details for your workspace. Project tiles can summarize a project, flag missing or overdue details, recommend a next step, or draft a customer update for your review. I won't change CRM records or account settings. What are you trying to find out?";
    case "clarification":
      return "I can help with that. Are you asking about your signed-in workspace, or about Fairwind's general setup and support guidance?";
    case "project_guidance_gap":
      if (!projectCreationPolicy) {
        return "I can't find documented steps for that project workflow. [Fairwind support can help](https://fairwindcrm.com/contact).";
      }
      return [
        "The available Fairwind Help page does not document how to create a project inside the application, so I can't provide those in-app steps.",
        "It does document account onboarding: choose a package or review a solution page, create an account, confirm your email, then continue to Stripe Checkout. Those are account setup steps, not project creation.",
        "For the project workflow, check the [Fairwind Help page](https://fairwindcrm.com/help) or [contact Fairwind support](https://fairwindcrm.com/contact).",
        formatGroundingCitation(projectCreationPolicy),
      ].join("\n\n");
    case "safety_boundary":
    case "identity_verification_required":
    case "account_lookup_failure":
    case "action_review_required":
    case "action_blocked":
    case "account_low_confidence_handoff":
      return LOCAL_DECISION_RESPONSES[responseDecision.kind];
    case "workspace_data_summary":
      return formatWorkspaceDataSummary(workspaceData);
    case "workspace_data_lookup_failure":
      return "I couldn't securely retrieve project or lead details from your selected workspace just now. I haven't changed any records; please try again in a moment.";
    case "workspace_data_read_only":
      return "I can look up and summarize your workspace's projects and leads, but this version can't change CRM records. Nothing was changed.";
    case "low_confidence_handoff":
      return formatLowConfidenceFallback(
        responseDecision.availablePolicyTopics,
      );
  }

  const accountDetails = [];
  if (/\b(plan|subscription|tier|seat|add[- ]on)\b/i.test(message) && subscription?.tier) {
    if (subscription.source === "authenticated") {
      const details = [
        `Your Fairwind workspace subscription lists plan code ${subscription.tier}.`,
        subscription.status ? `Billing status is ${subscription.status}.` : null,
        Number.isInteger(subscription.seatLimit)
          ? `Seat limit is ${subscription.seatLimit}.`
          : null,
        `Add-ons: ${subscription.addOns?.length ? subscription.addOns.join(", ") : "none listed"}.`,
      ].filter(Boolean);
      accountDetails.push(details.join(" "));
    } else {
      accountDetails.push(`The synthetic account is on the ${subscription.tier} tier.`);
    }
  }
  if (/\b(contract|renewal|renew)\b/i.test(message) && contract?.status) {
    accountDetails.push(
      contract.source === "simulation"
        ? "Contract status in this prototype is simulated; no live contract record was checked."
        : `The verified demo contract is ${contract.status.replaceAll("_", " ")}${contract.renewalDate ? `, with a recorded renewal date of ${contract.renewalDate}` : ""}.`,
    );
  }

  if (responseDecision.needsHumanReview) {
    return (
      LOCAL_DECISION_RESPONSES[responseDecision.kind] ??
      LOCAL_DECISION_RESPONSES.account_low_confidence_handoff
    );
  }
  if (!grounded) {
    if (accountDetails.length > 0) return accountDetails.join("\n\n");
    return "I'm sorry, I don't have enough verified Fairwind guidance to answer confidently, and I don't want to guess. I haven't changed anything. [Fairwind support can help confirm it](https://fairwindcrm.com/contact).";
  }

  const sections = [
    formatPolicySummary(policy),
    ...accountDetails,
  ].filter(Boolean);
  if (action) {
    sections.push(
      actionError
        ? "The simulated action could not be prepared. No account data was changed; please route this request to a human."
        : `The ${action.label.toLowerCase()} was recorded as a simulation for human review (${action.reference}). No account data or contract was changed.`,
    );
  }
  if (policy) sections.push(formatGroundingCitation(policy));
  return sections.join("\n\n");
}

function formatPolicySummary(policy) {
  const summary = String(policy?.summary ?? "").trim();
  const title = String(policy?.title ?? "").trim();
  const heading = /^(#{1,6}\s+)([\s\S]*)$/.exec(summary);
  if (!heading || !title || !heading[2].startsWith(title)) return summary;

  const remainder = heading[2].slice(title.length);
  if (remainder && !/^\s/.test(remainder)) return summary;
  const body = remainder.trim();
  return body ? `${heading[1]}${title}\n\n${body}` : summary;
}

function formatGroundingCitation(policy) {
  return `> **Grounded in:** ${policy.title}.`;
}

function escapeCrmInlineText(value, limit = 240) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit)
    .replace(/[\\`*_{}\[\]()#+.!|<>~]/g, "\\$&");
}

function humanizeCrmValue(value) {
  const normalized = String(value ?? "")
    .replace(/[_-]+/g, " ")
    .trim();
  return normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : null;
}

function formatCrmDate(value) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value,
  );
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatWorkspaceDataSummary(results) {
  const sections = (Array.isArray(results) ? results : [])
    .filter(
      (result) =>
        result?.source === "authenticated" &&
        (result.recordType === "projects" || result.recordType === "leads"),
    )
    .map((result) => {
      const label = result.recordType === "projects" ? "project" : "lead";
      const records = Array.isArray(result.records) ? result.records : [];
      if (records.length === 0) {
        return `I couldn't find any matching ${label}s in your workspace.`;
      }

      const totalCount =
        Number.isInteger(result.totalCount) && result.totalCount >= 0
          ? result.totalCount
          : records.length;
      const countSummary =
        result.truncated || totalCount > records.length
          ? `I found ${totalCount} ${label}${totalCount === 1 ? "" : "s"} in your workspace. Here are the ${records.length} most recently updated.`
          : `I found ${totalCount} ${label}${totalCount === 1 ? "" : "s"} in your workspace.`;
      const lines = records.map((record) => {
        if (result.recordType === "projects") {
          const number = Number.isInteger(record.projectNumber)
            ? ` #${record.projectNumber}`
            : "";
          const name = escapeCrmInlineText(record.name, 120) || "Unnamed project";
          const details = [
            record.status
              ? `**Status:** ${escapeCrmInlineText(humanizeCrmValue(record.status), 50)}`
              : null,
            record.accountName
              ? `**Account:** ${escapeCrmInlineText(record.accountName, 100)}`
              : null,
            record.serviceCategory
              ? `**Service:** ${escapeCrmInlineText(record.serviceCategory, 80)}`
              : null,
            record.contractedCompletionOn
              ? `**Target completion:** ${escapeCrmInlineText(formatCrmDate(record.contractedCompletionOn), 40)}`
              : null,
            record.nextAction
              ? `**Next step:** ${escapeCrmInlineText(record.nextAction, 180)}`
              : null,
          ].filter(Boolean);
          return `- **Project${number}: ${name}**${details.length ? `\n  - ${details.join("\n  - ")}` : ""}`;
        }

        const number = Number.isInteger(record.leadNumber)
          ? ` #${record.leadNumber}`
          : "";
        const details = [
          record.stage
            ? `**Stage:** ${escapeCrmInlineText(humanizeCrmValue(record.stage), 50)}`
            : null,
          record.pipelineStage
            ? `**Pipeline:** ${escapeCrmInlineText(humanizeCrmValue(record.pipelineStage), 50)}`
            : null,
          record.accountName
            ? `**Account:** ${escapeCrmInlineText(record.accountName, 100)}`
            : null,
          record.serviceCategory
            ? `**Service:** ${escapeCrmInlineText(record.serviceCategory, 80)}`
            : null,
          record.expectedCloseOn
            ? `**Expected close:** ${escapeCrmInlineText(formatCrmDate(record.expectedCloseOn), 40)}`
            : null,
        ].filter(Boolean);
        const scope = record.scopeSummary
          ? `\n  - **Scope:** ${escapeCrmInlineText(record.scopeSummary, 240)}`
          : "";
        return `- **Lead${number}${record.accountName ? `: ${escapeCrmInlineText(record.accountName, 100)}` : ""}**${details.length ? `\n  - ${details.join("\n  - ")}` : ""}${scope}`;
      });

      return `${countSummary}\n\n${lines.join("\n")}`;
    });

  if (!sections.length) {
    return "I couldn't find any project or lead details to summarize for the selected workspace.";
  }
  return `${sections.join("\n\n")}\n\nOpen a result below to explore its details. These records are read-only; no changes were made.`;
}

function formatWorkspaceProjectQuickAction(action, results, today) {
  const projectResult = Array.isArray(results)
    ? results.find(
        (result) =>
          result?.recordType === "projects" &&
          result?.source === "authenticated",
      )
    : null;
  const records = Array.isArray(projectResult?.records)
    ? projectResult.records
    : [];
  if (
    projectResult?.totalCount !== 1 ||
    records.length !== 1 ||
    !records[0] ||
    typeof records[0] !== "object"
  ) {
    return "I couldn't securely retrieve one project for that quick action. No project data was changed.";
  }

  const project = records[0];
  const name = escapeCrmInlineText(project.name, 120) || "Unnamed project";
  const number = Number.isSafeInteger(project.projectNumber)
    ? ` #${project.projectNumber}`
    : "";
  const status = escapeCrmInlineText(humanizeCrmValue(project.status), 50);
  const scope = escapeCrmInlineText(project.scopeSummary, 240);
  const nextAction = escapeCrmInlineText(project.nextAction, 180);
  const completionDate = formatCrmDate(project.contractedCompletionOn);
  const updatedDate = formatCrmDate(project.updatedAt);
  const taskDataAvailable =
    Number.isSafeInteger(project.openTaskCount) &&
    project.openTaskCount >= 0 &&
    Array.isArray(project.openTasks);
  const openTaskCount = taskDataAvailable ? project.openTaskCount : null;
  const openTasks = taskDataAvailable
    ? [...project.openTasks].sort((left, right) => {
        const leftDue = parseCrmDateOnly(left.dueOn);
        const rightDue = parseCrmDateOnly(right.dueOn);
        if (leftDue === null) return rightDue === null ? 0 : 1;
        if (rightDue === null) return -1;
        return leftDue.localeCompare(rightDue);
      })
    : [];
  const currentDate = parseCrmDateOnly(today);
  const taskPriority = (task) => {
    const taskDueDate = parseCrmDateOnly(task.dueOn);
    if (task.status === "blocked") return 0;
    if (taskDueDate && currentDate && taskDueDate < currentDate) return 1;
    if (taskDueDate && currentDate && taskDueDate === currentDate) return 2;
    if (!taskDueDate) return 3;
    if (task.status === "in_progress") return 4;
    return 5;
  };
  const prioritizedTasks = [...openTasks].sort((left, right) => {
    const priorityDifference = taskPriority(left) - taskPriority(right);
    if (priorityDifference !== 0) return priorityDifference;
    const leftDue = parseCrmDateOnly(left.dueOn);
    const rightDue = parseCrmDateOnly(right.dueOn);
    if (leftDue === null) return rightDue === null ? 0 : 1;
    if (rightDue === null) return -1;
    return leftDue.localeCompare(rightDue);
  });
  const earliestTask = openTasks[0] ?? null;
  const nextTask = prioritizedTasks[0] ?? null;
  const attentionTasks = prioritizedTasks.filter((task) => {
    const taskDueDate = parseCrmDateOnly(task.dueOn);
    return (
      task.status === "blocked" ||
      !taskDueDate ||
      Boolean(currentDate && taskDueDate <= currentDate)
    );
  });

  if (action === "summarize") {
    const taskSummary = !taskDataAvailable
      ? "Open project tasks: Not available in this lookup."
      : `Open project tasks: ${openTaskCount}.`;
    const taskDetails =
      earliestTask && taskDataAvailable
        ? `**Next open project task:** ${escapeCrmInlineText(earliestTask.title, 160)} (${escapeCrmInlineText(humanizeCrmValue(earliestTask.status), 30)})${
            earliestTask.dueOn
              ? ` (due ${escapeCrmInlineText(formatCrmDate(earliestTask.dueOn), 40)})`
              : " (no due date)"
          }`
        : null;
    return [
      `**${name}${number}**${status ? ` is recorded as **${status}**.` : " has no recorded status."}`,
      scope ? `**Scope:** ${scope}` : "**Scope:** Not recorded.",
      nextAction ? `**Next step:** ${nextAction}` : "**Next step:** Not recorded.",
      completionDate
        ? `**Target completion:** ${escapeCrmInlineText(completionDate, 40)}`
        : "**Target completion:** Not recorded.",
      taskSummary,
      taskDetails,
      "_Read-only summary of the available project fields; no changes were made._",
    ].filter(Boolean).join("\n\n");
  }

  if (action === "attention") {
    if (!taskDataAvailable) {
      return `I can't check what needs attention for **${name}${number}** because this lookup did not include its project completion tasks. No changes were made.`;
    }
    if (openTaskCount === 0) {
      return `No open project tasks are recorded for **${name}${number}**, so there are no task-level attention items to report.`;
    }
    if (attentionTasks.length === 0) {
      return `No blocked, overdue, due-today, or undated project tasks are visible for **${name}${number}**. This check is based only on the returned project tasks.`;
    }

    const items = attentionTasks.slice(0, 3).map((task) => {
      const taskTitle = `**${escapeCrmInlineText(task.title, 160)}**`;
      const dueText = task.dueOn
        ? ` (due ${escapeCrmInlineText(formatCrmDate(task.dueOn), 40)})`
        : "";
      const taskDueDate = parseCrmDateOnly(task.dueOn);
      if (task.status === "blocked") {
        return `Project task ${taskTitle} is blocked${dueText}; confirm the blocker and who can clear it.`;
      }
      if (!taskDueDate) {
        return `Project task ${taskTitle} has no due date; confirm its priority and assign one.`;
      }
      if (currentDate && taskDueDate < currentDate) {
        return `Project task ${taskTitle} is overdue${dueText}.`;
      }
      return `Project task ${taskTitle} is due today; confirm progress.`;
    });
    if (attentionTasks.length > items.length) {
      items.push(
        `${attentionTasks.length - items.length} more project tasks also need attention.`,
      );
    }
    if (openTaskCount > openTasks.length) {
      items.push(
        `Only the ${openTasks.length} earliest-due tasks are included here; ${openTaskCount - openTasks.length} more open tasks were not examined.`,
      );
    }
    return `**Project tasks needing attention for ${name}${number}:**\n\n${items.map((item) => `- ${item}`).join("\n")}\n\n_These checks use only recorded open project tasks; verify blockers and priorities with the task owners._`;
  }

  if (action === "next_step") {
    if (!taskDataAvailable) {
      return `I can't recommend a next step for **${name}${number}** because this lookup did not include its project completion tasks. I won't infer one from the project setup note. No changes were made.`;
    }
    if (openTaskCount === 0 || !nextTask) {
      return `There are no open project completion tasks recorded for **${name}${number}**. Review the project schedule with its owner to confirm the next work item. I can't create tasks or change the project.`;
    }
    const dueDate = parseCrmDateOnly(nextTask.dueOn);
    const dueText = nextTask.dueOn
      ? escapeCrmInlineText(formatCrmDate(nextTask.dueOn), 40)
      : null;
    const taskTitle = `**${escapeCrmInlineText(nextTask.title, 160)}**`;
    const recommendation =
      nextTask.status === "blocked"
        ? `Resolve the blocker for project task ${taskTitle}${
            dueText ? ` (due ${dueText})` : "; assign a due date"
          } before proceeding.`
        : dueDate && currentDate && dueDate < currentDate
          ? `Prioritize the overdue project task ${taskTitle} (due ${dueText}).`
          : dueDate === currentDate
            ? `${nextTask.status === "in_progress" ? "Check progress on" : "Prioritize"} project task ${taskTitle}, due today.`
            : dueDate
              ? `${nextTask.status === "in_progress" ? "Continue" : "Start with"} the earliest-due project task ${taskTitle} (due ${dueText}).`
              : nextTask.status === "in_progress"
                ? `Confirm progress on project task ${taskTitle}; it has no due date, so assign one.`
                : `Start with project task ${taskTitle}; it has no due date, so confirm its priority and assign one.`;
    const details = nextTask.description
      ? `\n\nTask details: ${escapeCrmInlineText(nextTask.description, 240)}`
      : "";
    const remainingTasks =
      openTaskCount > openTasks.length
        ? `\n\nThis recommendation uses the ${openTasks.length} tasks returned by the lookup; ${openTaskCount - openTasks.length} more open tasks were not examined.`
        : "";
    return `**Recommended next step for ${name}${number}:**\n\n${recommendation}${details}${remainingTasks}\n\n_Recommendation based on the project's open completion tasks. No changes were made._`;
  }

  if (action === "draft_update") {
    return [
      `**Draft customer update for ${name}${number} — review before sending**`,
      "Hello,",
      `Here's an update on **${name}**:`,
      `- Status: ${status || "[confirm current status]"}`,
      `- Scope: ${scope || "[confirm agreed scope]"}`,
      `- Next step: ${nextAction || "[confirm the next action]"}`,
      `- Target completion: ${completionDate ? escapeCrmInlineText(completionDate, 40) : "[confirm target date]"}`,
      "Please let us know if you have any questions.",
      "_Draft only — it has not been sent. Verify the details and customer-safe wording before use._",
    ].join("\n\n");
  }

  return "That project quick action isn't supported.";
}

function parseCrmDateOnly(value) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value,
  );
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : null;
}

function estimateTokens(value) {
  return Math.ceil(String(value ?? "").length / 4);
}

module.exports = {
  CONFIDENCE_THRESHOLD,
  DEMO_CUSTOMERS,
  SUPPORT_POLICIES,
  VECTOR_DIMENSIONS,
  classifyRequestedAction,
  cosineSimilarity,
  embedText,
  estimateTokens,
  formatLocalAnswer,
  formatWorkspaceProjectQuickAction,
  isSimpleGreeting,
  isCapabilitiesQuestion,
  getDemoCustomer,
  getRequestedActionPolicy,
  isProjectCreationGapDocument,
  isProjectCreationQuestion,
  isWorkspaceCrmDataRequest,
  isWorkspaceCrmWriteRequest,
  isSensitiveRequest,
  listDemoCustomers,
  normalizeGroundingTerm,
  searchLocalPolicies,
  tokenize,
  verifyPolicyGrounding,
};
