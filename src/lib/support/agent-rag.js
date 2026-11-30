"use strict";

const EMBEDDING_DIMENSIONS = 1536;
const MAX_POLICY_MATCHES = 6;

const TIER_RANK = Object.freeze({
  Starter: 1,
  Team: 2,
  Business: 3,
});

function isVisiblePolicy(minTier, tier) {
  if (minTier === "Any") return true;
  return Boolean(
    tier &&
      TIER_RANK[tier] &&
      TIER_RANK[minTier] &&
      TIER_RANK[tier] >= TIER_RANK[minTier],
  );
}

function parseGeminiEmbedding(body) {
  return validateEmbedding(body?.embedding?.values, "Gemini");
}

function parseGeminiEmbeddings(body, expectedCount) {
  const embeddings = body?.embeddings;
  if (
    !Array.isArray(embeddings) ||
    embeddings.length !== expectedCount
  ) {
    throw new Error("Gemini returned an invalid embedding batch.");
  }
  return embeddings.map((item) => validateEmbedding(item?.values, "Gemini"));
}

function parseGeminiEmbeddingTokens(body) {
  const tokens = body?.usageMetadata?.promptTokenCount;
  return Number.isInteger(tokens) && tokens >= 0 ? tokens : null;
}

function validateEmbedding(embedding, provider) {
  if (
    !Array.isArray(embedding) ||
    embedding.length !== EMBEDDING_DIMENSIONS ||
    embedding.some(
      (component) => typeof component !== "number" || !Number.isFinite(component),
    )
  ) {
    throw new Error(`${provider} returned an invalid policy embedding.`);
  }
  return embedding;
}

function parsePolicyMatches(body, tier) {
  if (!Array.isArray(body)) {
    throw new Error("Vector search returned an invalid policy response.");
  }

  return body
    .flatMap((row) => {
      if (row === null || typeof row !== "object") return [];
      const record = row;
      if (
        typeof record.id !== "string" ||
        typeof record.title !== "string" ||
        typeof record.content !== "string" ||
        typeof record.summary !== "string" ||
        typeof record.min_tier !== "string" ||
        typeof record.score !== "number" ||
        !Number.isFinite(record.score) ||
        (record.audience !== undefined && record.audience !== "customer") ||
        !isVisiblePolicy(record.min_tier, tier)
      ) {
        return [];
      }
      const sourceUrl = isSafeSourceUrl(record.source_url)
        ? new URL(record.source_url).href
        : null;
      return [
        {
          id: record.id,
          title: record.title,
          content: record.content,
          summary: record.summary,
          minTier: record.min_tier,
          score: Math.max(0, Math.min(1, record.score)),
          sourcePath:
            typeof record.source_path === "string" ? record.source_path : null,
          sourceUrl,
        },
      ];
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_POLICY_MATCHES);
}

function isSafeSourceUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = {
  EMBEDDING_DIMENSIONS,
  MAX_POLICY_MATCHES,
  parseGeminiEmbedding,
  parseGeminiEmbeddingTokens,
  parseGeminiEmbeddings,
  parsePolicyMatches,
};
