type SupportAgentRagPolicy = {
  id: string;
  title: string;
  content: string;
  summary: string;
  minTier: string;
  score: number;
  sourcePath: string | null;
  sourceUrl: string | null;
};

declare const agentRag: {
  EMBEDDING_DIMENSIONS: number;
  MAX_POLICY_MATCHES: number;
  parseGeminiEmbedding(body: unknown): number[];
  parseGeminiEmbeddingTokens(body: unknown): number | null;
  parseGeminiEmbeddings(body: unknown, expectedCount: number): number[][];
  parsePolicyMatches(
    body: unknown,
    tier: string | null,
  ): SupportAgentRagPolicy[];
};

export = agentRag;
