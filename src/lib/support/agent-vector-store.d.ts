type SupportAgentVectorDocument = {
  id: string;
  title: string;
  content: string;
  summary: string;
  audience: string;
  corpus: string;
  source_path: string;
  source_url: string | null;
  module: string;
  content_hash: string;
  chunk_index: number;
  min_tier: string;
  embedding: number[];
};

type SupportAgentVectorIndex = {
  version: number;
  dimension: number;
  embeddingModel: string;
  documents: SupportAgentVectorDocument[];
};

declare const agentVectorStore: {
  readLocalVectorIndex(
    filePath: string,
    expectedEmbeddingModel?: string,
  ): Promise<SupportAgentVectorIndex | null>;
  searchLocalVectorIndex(
    index: SupportAgentVectorIndex,
    queryEmbedding: number[],
    options?: {
      embeddingModel?: string;
      tier?: string | null;
      limit?: number;
    },
  ): Array<{
    id: string;
    title: string;
    content: string;
    summary: string;
    minTier: string;
    score: number;
    sourcePath: string | null;
    sourceUrl: string | null;
  }>;
  searchLocalVectorIndexLexically(
    index: SupportAgentVectorIndex,
    query: string,
    options?: {
      tier?: string | null;
      limit?: number;
    },
  ): Array<{
    id: string;
    title: string;
    content: string;
    summary: string;
    minTier: string;
    score: number;
    sourcePath: string | null;
    sourceUrl: string | null;
  }>;
  syncLocalVectorIndex(
    filePath: string,
    input: {
      corpus: string;
      embeddingModel: string;
      documents: SupportAgentVectorDocument[];
    },
  ): Promise<{ documentCount: number; removedCount: number }>;
};

export = agentVectorStore;
