type GeminiSettings = {
  apiKey: string;
  chatModel: string;
  embeddingModel: string;
};

type GeminiEnvironment = {
  SUPPORT_AGENT_GEMINI_API_KEY?: string;
  SUPPORT_AGENT_GEMINI_MODEL?: string;
  SUPPORT_AGENT_GEMINI_EMBEDDING_MODEL?: string;
  [key: string]: string | undefined;
};

declare const agentProvider: {
  getGeminiSettings(environment?: GeminiEnvironment): GeminiSettings | null;
  getGenerationFailureCode(finishReason: unknown): string | null;
};

export = agentProvider;
