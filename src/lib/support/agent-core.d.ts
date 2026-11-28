type SupportAgentPolicy = {
  id: string;
  title: string;
  content: string;
  summary: string;
  minTier: string;
  score: number;
};

type SupportAgentHistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

type SupportAgentContext = {
  action: unknown;
  actionError: boolean;
  confidence: number;
  contract: unknown;
  documents: SupportAgentPolicy[];
  escalated: boolean;
  grounded: boolean;
  history: SupportAgentHistoryMessage[];
  identity: unknown;
  message: string;
  policy: SupportAgentPolicy | null;
  subscription: unknown;
};

type SupportAgentTools = {
  verifyIdentity(
    customerId: string,
    options?: { simulation?: string; signal?: AbortSignal },
  ): Promise<{
    verified: boolean;
    displayName?: string;
    businessName?: string;
    workspaceRole?: string | null;
  }>;
  getSubscriptionTier(
    customerId: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ tier: string }>;
  getContractStatus(
    customerId: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ status: string; renewalDate?: string | null }>;
  simulateAction(
    customerId: string,
    actionType: string,
    options?: { simulation?: string; signal?: AbortSignal },
  ): Promise<{ label: string; reference: string }>;
};

type SupportAgentPolicyTools = {
  CONFIDENCE_THRESHOLD: number;
  classifyRequestedAction(message: string): string | null;
  estimateTokens(value: string): number;
  formatLocalAnswer(context: SupportAgentContext): string;
  isSensitiveRequest(message: string): boolean;
  verifyPolicyGrounding(
    query: string,
    policy: SupportAgentPolicy | null,
  ): { verified: boolean; matchedTerms: string[] };
};

type RunSupportAgentInput = {
  customerId: string;
  history?: SupportAgentHistoryMessage[];
  message: string;
  signal?: AbortSignal;
  simulation?: string;
};

type RunSupportAgentDependencies = {
  compose:
    | ((
        context: SupportAgentContext & {
          onToken: (token: string) => Promise<void>;
          signal?: AbortSignal;
        },
      ) => Promise<{
        text: string;
        usage?: {
          promptTokens?: number;
          completionTokens?: number;
        } | null;
        model?: string;
      }>)
    | null;
  emit?: (event: unknown) => void | Promise<void>;
  estimateCost?: (tokens: {
    inputTokens: number;
    outputTokens: number;
  }) => number | null;
  model?: string;
  now?: () => number;
  policyTools: SupportAgentPolicyTools;
  retrieve: (
    query: string,
    tier: string | null,
    options: { signal?: AbortSignal },
  ) => Promise<{
    documents: SupportAgentPolicy[];
    source: string;
    warning?: string | null;
  }>;
  tools: SupportAgentTools;
};

declare function runSupportAgent(
  input: RunSupportAgentInput,
  dependencies: RunSupportAgentDependencies,
): Promise<{
  aborted?: boolean;
  answer?: string;
  confidence?: number;
  escalated?: boolean;
  metrics?: {
    estimatedCostUsd: number | null;
    inputTokens: number;
    latencyMs: number;
    model: string;
    outputTokens: number;
  };
}>;

declare const agentCore: { runSupportAgent: typeof runSupportAgent };
export = agentCore;
