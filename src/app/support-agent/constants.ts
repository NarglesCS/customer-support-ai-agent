import type {
  AgentMetrics,
  ChatMessage,
  ProjectQuickActionConfig,
} from "./support-agent-console.types";

export const PROJECT_QUICK_ACTIONS: ProjectQuickActionConfig[] = [
  {
    action: "summarize",
    label: "Summarize",
    prompt: "Summarize this project",
  },
  {
    action: "attention",
    label: "What needs attention?",
    prompt: "What needs attention on this project?",
  },
  {
    action: "next_step",
    label: "Recommend next step",
    prompt: "Recommend the next step for this project",
  },
  {
    action: "draft_update",
    label: "Draft customer update",
    prompt: "Draft a customer update for this project",
  },
];

export const INITIAL_MESSAGE: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "I can check your signed-in Fairwind workspace subscription, projects, and leads, and find relevant support guidance. Project tiles can summarize records, surface attention items, recommend next steps, and draft customer updates for review. CRM records remain read-only; contract checks and account actions are simulated.",
  status: "complete",
};

export const EMPTY_METRICS: AgentMetrics = {
  estimatedCostUsd: 0,
  embeddingTokens: 0,
  inputTokens: 0,
  latencyMs: 0,
  model: "Local grounded demo",
  outputTokens: 0,
};
