type GeminiIntent = {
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
  useActiveWorkspaceReference: boolean;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

declare const agentGeminiIntent: {
  classifyGeminiIntent(
    message: string,
    options?: {
      apiKey?: string;
      model?: string;
      history?: Array<{
        role: "user" | "assistant";
        content: string;
      }>;
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
      timeoutMs?: number;
      activeWorkspaceReferenceType?: "projects" | "leads" | null;
    },
  ): Promise<GeminiIntent>;
  parseGeminiIntent(
    payload: unknown,
    defaultModel: string,
    context?: { activeWorkspaceReferenceType?: "projects" | "leads" | null },
  ): GeminiIntent;
};

export = agentGeminiIntent;
