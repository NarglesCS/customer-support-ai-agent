type SupportAgentRequest = {
  customerId: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  message: string;
  workspaceReference?: {
    recordType: "projects" | "leads";
    recordNumber: number;
  };
  workspaceAction?: "summarize" | "attention" | "next_step" | "draft_update";
  simulation: "none" | "tool_failure" | "llm_timeout" | "llm_rate_limit";
};

type SupportAgentValidation =
  | { ok: true; value: SupportAgentRequest }
  | { ok: false; error: string };

declare const agentValidation: {
  MAX_HISTORY_ITEMS: number;
  MAX_HISTORY_MESSAGE_LENGTH: number;
  MAX_MESSAGE_LENGTH: number;
  validateSupportAgentRequest(
    input: unknown,
    options?: { allowSimulation?: boolean; customerIds?: string[] },
  ): SupportAgentValidation;
};

export = agentValidation;
