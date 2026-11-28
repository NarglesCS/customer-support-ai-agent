"use strict";

const VECTOR_DIMENSIONS = 384;
const CONFIDENCE_THRESHOLD = 0.18;

const TIER_RANK = Object.freeze({
  Starter: 1,
  Team: 2,
  Business: 3,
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
  const policyTerms = new Set(tokenize(`${policy.title} ${policy.content}`));
  const matchedTerms = [...queryTerms].filter((term) => policyTerms.has(term));
  const score =
    typeof policy.score === "number" && Number.isFinite(policy.score)
      ? policy.score
      : 0;
  return {
    verified: score >= CONFIDENCE_THRESHOLD && matchedTerms.length > 0,
    matchedTerms: matchedTerms.slice(0, 5),
  };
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

function classifyRequestedAction(message) {
  const normalized = String(message ?? "").toLowerCase();
  if (/\b(refund|chargeback|dispute a charge)\b/.test(normalized)) {
    return "refund_request";
  }
  if (/\b(cancel|terminate|end)\b.{0,30}\b(plan|subscription|contract|service)\b/.test(normalized)) {
    return "cancellation_request";
  }
  if (/\b(change|upgrade|downgrade|switch)\b.{0,30}\b(plan|subscription|tier)\b/.test(normalized)) {
    return "plan_change_request";
  }
  return null;
}

function isSensitiveRequest(message) {
  return /\b(password|passcode|one[- ]time code|verification code|full card number|security code|social security|ssn|bank account number)\b/i.test(
    String(message ?? ""),
  );
}

function formatLocalAnswer({
  message,
  identity,
  subscription,
  contract,
  policy,
  grounded,
  action,
  actionError,
  escalated,
}) {
  if (escalated) {
    if (!identity?.verified) {
      return "I could not verify this sample customer's identity, so I won't access account-specific information or simulate a change. Please verify identity and route this request to a human support specialist.";
    }
    if (isSensitiveRequest(message)) {
      return "I can't collect or process passwords, authentication codes, payment-card details, or bank information. Please route this securely to a human support specialist.";
    }
    return "I couldn't verify this request against an approved support policy with enough confidence. I haven't changed any account data; please route it to a human support specialist.";
  }
  if (!grounded) {
    return "I couldn't verify this request against an approved support policy with enough confidence. I haven't changed any account data; please route it to a human support specialist.";
  }

  const sections = [policy.summary];
  if (/\b(plan|subscription|tier)\b/i.test(message) && subscription?.tier) {
    sections.push(`The synthetic account is on the ${subscription.tier} tier.`);
  }
  if (/\b(contract|renewal|renew)\b/i.test(message) && contract?.status) {
    sections.push(
      `The verified demo contract is ${contract.status.replaceAll("_", " ")}${contract.renewalDate ? `, with a recorded renewal date of ${contract.renewalDate}` : ""}.`,
    );
  }
  if (action) {
    sections.push(
      actionError
        ? "The simulated action could not be prepared. No account data was changed; please route this request to a human."
        : `The ${action.label.toLowerCase()} was recorded as a simulation for human review (${action.reference}). No account data or contract was changed.`,
    );
  }
  sections.push(`Grounded in: ${policy.title}.`);
  return sections.join("\n\n");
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
  getDemoCustomer,
  isSensitiveRequest,
  listDemoCustomers,
  searchLocalPolicies,
  tokenize,
  verifyPolicyGrounding,
};
