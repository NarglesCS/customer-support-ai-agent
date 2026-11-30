type GeminiIntent = {
  route:
    | "workspace_data"
    | "workspace_write"
    | "account_data"
    | "account_action"
    | "support_guidance"
    | "general"
    | "other";
  kind: "workspace_data" | "workspace_write" | "other";
  recordType?: "projects" | "leads" | "both";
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
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<GeminiIntent>;
  parseGeminiIntent(payload: unknown, defaultModel: string): GeminiIntent;
};

export = agentGeminiIntent;
