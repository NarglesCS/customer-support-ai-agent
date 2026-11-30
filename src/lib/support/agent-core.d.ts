type SupportAgentPolicy = {
  id: string;
  title: string;
  content: string;
  summary: string;
  minTier: string;
  score: number;
  sourcePath?: string | null;
  sourceUrl?: string | null;
};

type SupportAgentHistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

type SupportAgentResponseDecision = {
  kind: string;
  needsHumanReview: boolean;
  allowDynamicResponse: boolean;
  guidance: string;
  availablePolicyTopics?: string[];
};

type SupportAgentWorkspaceTask = {
  title: string;
  description: string | null;
  dueOn: string | null;
  status: "todo" | "in_progress" | "blocked";
  kind: "activity" | "milestone";
};

type SupportAgentWorkspaceRecord = Record<
  string,
  string | number | null | SupportAgentWorkspaceTask[]
>;

type SupportAgentWorkspaceData = {
  recordType: "projects" | "leads";
  totalCount: number;
  truncated: boolean;
  records: SupportAgentWorkspaceRecord[];
  source: "authenticated";
};

type SupportAgentWorkspaceReference = {
  recordType: "projects" | "leads";
  recordNumber: number;
};

type SupportAgentProjectQuickAction =
  | "summarize"
  | "attention"
  | "next_step"
  | "draft_update";

type SupportAgentSessionAccountContext = {
  subscription: {
    tier: string;
    status: string | null;
    seatLimit: number | null;
    addOns: string[];
    source: "authenticated";
  } | null;
  contract: {
    status: string;
    renewalDate: string | null;
    source: "simulation";
  } | null;
};

type SupportAgentIntent = {
  route:
    | "workspace_data"
    | "workspace_write"
    | "account_data"
    | "account_action"
    | "support_guidance"
    | "general"
    | "other"
    | "out_of_scope";
  kind: "workspace_data" | "workspace_write" | "other";
  recordType?: "projects" | "leads" | "both";
  useActiveWorkspaceReference?: boolean;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

type SupportAgentContext = {
  accountSpecific?: boolean;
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
  responseDecision: SupportAgentResponseDecision;
  responseMode?: "answer" | "clarify" | "discovery";
  subscription: unknown;
  workspaceData?: SupportAgentWorkspaceData[];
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
  searchWorkspaceProjects(
    customerId: string,
    searchQuery: string,
    options?: { signal?: AbortSignal },
  ): Promise<SupportAgentWorkspaceData>;
  searchWorkspaceLeads(
    customerId: string,
    searchQuery: string,
    options?: { signal?: AbortSignal },
  ): Promise<SupportAgentWorkspaceData>;
};

type SupportAgentPolicyTools = {
  CONFIDENCE_THRESHOLD: number;
  classifyRequestedAction(message: string): string | null;
  estimateTokens(value: string): number;
  formatLocalAnswer(context: SupportAgentContext): string;
  formatWorkspaceProjectQuickAction(
    action: SupportAgentProjectQuickAction,
    results: SupportAgentWorkspaceData[],
    today: string,
  ): string;
  getRequestedActionPolicy(actionType: string | null): {
    executionMode: "simulation" | "human_review";
    requiresAccountContext: boolean;
    requiresOwnerVerification: boolean;
    requiresSubscription: boolean;
    requiresActiveContract: boolean;
    requiresHumanReview: boolean;
    requiredTools: readonly string[];
  } | null;
  isProjectCreationGapDocument(policy: unknown): boolean;
  isProjectCreationQuestion(message: string): boolean;
  isSensitiveRequest(message: string): boolean;
  isWorkspaceCrmWriteRequest?(message: string): boolean;
  verifyPolicyGrounding(
    query: string,
    policy: SupportAgentPolicy | null,
  ): { verified: boolean; matchedTerms: string[] };
};

type RunSupportAgentInput = {
  customerId: string;
  history?: SupportAgentHistoryMessage[];
  message: string;
  sessionAccountContext?: SupportAgentSessionAccountContext | null;
  signal?: AbortSignal;
  simulation?: string;
  workspaceReference?: SupportAgentWorkspaceReference;
  workspaceAction?: SupportAgentProjectQuickAction;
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
  plan?:
    | ((input: {
        completedSteps: Array<{ tool: string; result: unknown }>;
        history: SupportAgentHistoryMessage[];
        intentRoute: SupportAgentIntent["route"] | null;
        message: string;
        signal?: AbortSignal;
      }) => Promise<unknown>)
    | null;
  emit?: (event: unknown) => void | Promise<void>;
  estimateCost?: (tokens: {
    embeddingTokens: number | null;
    inputTokens: number;
    outputTokens: number;
  }) => number | null;
  classifySupportIntent?: (
    message: string,
    signal?: AbortSignal,
    context?: {
      history: SupportAgentHistoryMessage[];
      activeWorkspaceReferenceType: "projects" | "leads" | null;
    },
  ) => Promise<SupportAgentIntent>;
  dataMode?: "demo" | "authenticated";
  model?: string;
  now?: () => number;
  policyTools: SupportAgentPolicyTools;
  retrieve: (
    query: string,
    tier: string | null,
    options: { signal?: AbortSignal },
  ) => Promise<{
    documents: SupportAgentPolicy[];
    embeddingTokens?: number | null;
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
    embeddingTokens: number | null;
    inputTokens: number;
    latencyMs: number;
    model: string;
    outputTokens: number;
  };
}>;

declare const agentCore: { runSupportAgent: typeof runSupportAgent };
export = agentCore;
