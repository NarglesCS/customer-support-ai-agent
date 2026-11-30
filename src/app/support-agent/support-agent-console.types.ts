export type CustomerProfile = {
  id: string;
  displayName: string;
  businessName: string;
  tier: string | null;
  subscriptionStatus?: string | null;
  seatLimit?: number | null;
  addOns?: string[];
};

export type Role = "user" | "assistant";
export type MessageStatus =
  | "streaming"
  | "complete"
  | "interrupted"
  | "error"
  | "escalated";

export type WorkspaceProjectRecord = {
  projectNumber: number | null;
  name: string | null;
  status: string | null;
  accountName: string | null;
  serviceCategory: string | null;
  scopeSummary: string | null;
  nextAction: string | null;
  contractedCompletionOn: string | null;
  updatedAt: string | null;
  openTaskCount: number | null;
  openTasks: Array<{
    title: string;
    description: string | null;
    dueOn: string | null;
    status: "todo" | "in_progress" | "blocked";
    kind: "activity" | "milestone";
  }> | null;
};

export type WorkspaceLeadRecord = {
  leadNumber: number | null;
  accountName: string | null;
  marketSegment: string | null;
  serviceCategory: string | null;
  stage: string | null;
  pipelineStage: string | null;
  workModel: string | null;
  scopeSummary: string | null;
  expectedCloseOn: string | null;
  updatedAt: string | null;
};

export type WorkspaceDataResult =
  | {
      recordType: "projects";
      totalCount: number;
      truncated: boolean;
      records: WorkspaceProjectRecord[];
      source: "authenticated";
    }
  | {
      recordType: "leads";
      totalCount: number;
      truncated: boolean;
      records: WorkspaceLeadRecord[];
      source: "authenticated";
    };

export type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  status?: MessageStatus;
  workspaceData?: WorkspaceDataResult[];
};

export type ChatTurn = {
  role: Role;
  content: string;
};

export type ToolStatus = "running" | "complete" | "failed" | "skipped";

export type ToolStep = {
  tool: string;
  label: string;
  status: ToolStatus;
  summary: string;
  latencyMs: number;
};

export type AgentMetrics = {
  estimatedCostUsd: number | null;
  embeddingTokens: number | null;
  inputTokens: number;
  latencyMs: number;
  model: string;
  outputTokens: number;
};

export type AgentTrace = {
  agentPlan: {
    tools: string[];
    responseMode: "answer" | "clarify" | "discovery";
  };
  confidence: number;
  confidenceThreshold: number;
  escalated: boolean;
  grounding: { verified: boolean; matchedTerms: string[] };
  model: string;
  policySource: string;
  promptTrace: string[];
  retrievedDocuments: Array<{
    id: string;
    title: string;
    score: number;
    sourcePath: string | null;
    sourceUrl: string | null;
  }>;
  toolSteps: ToolStep[];
  warning: string | null;
};

export type ProjectQuickAction =
  | "summarize"
  | "attention"
  | "next_step"
  | "draft_update";

export type AgentEvent =
  | { type: "status"; message: string }
  | {
      type: "tool";
      tool: string;
      label: string;
      status: ToolStatus;
      summary: string;
      latencyMs: number;
    }
  | { type: "trace"; trace: AgentTrace }
  | { type: "delta"; text: string }
  | { type: "replace"; text: string }
  | { type: "fallback"; reason: string; message: string }
  | { type: "error"; message: string }
  | {
      type: "done";
      answer: string;
      escalated: boolean;
      confidence: number;
      metrics: AgentMetrics;
      responseKind?: "greeting" | "workspace_data" | "workspace_action";
      omitFromModelContext?: boolean;
      workspaceData?: WorkspaceDataResult[];
      workspaceAction?: ProjectQuickAction;
    };

export type WorkspaceRecordReference = {
  recordType: "projects" | "leads";
  recordNumber: number;
};

export type ProjectQuickActionConfig = {
  action: ProjectQuickAction;
  label: string;
  prompt: string;
};

export type RecognitionResult = {
  isFinal: boolean;
  0: { transcript: string };
};

export type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
};

export type RecognitionErrorEvent = { error: string };

export type BrowserRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export type BrowserWindow = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};
