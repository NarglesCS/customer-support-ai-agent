"use strict";

const { randomUUID } = require("node:crypto");
const { mkdir, readFile, rename, unlink, writeFile } = require("node:fs/promises");
const path = require("node:path");
const {
  EMBEDDING_DIMENSIONS,
  MAX_POLICY_MATCHES,
  parsePolicyMatches,
} = require("./agent-rag.js");
const {
  cosineSimilarity: localCosineSimilarity,
  embedText: embedLocalText,
  normalizeGroundingTerm,
  tokenize,
} = require("./agent-policies.js");

const INDEX_VERSION = 1;
const OFFLINE_QUERY_STOP_WORDS = new Set([
  "doe",
  "does",
  "fairwind",
  "give",
  "help",
  "many",
  "much",
  "policy",
  "policies",
  "provide",
  "show",
  "support",
  "tell",
  "they",
  "which",
]);
const OFFLINE_TERM_ALIASES = Object.freeze({
  cancellation: "cancel",
  connected: "connect",
  connection: "connect",
  connecting: "connect",
  included: "include",
  pricing: "price",
});

async function readLocalVectorIndex(filePath, expectedEmbeddingModel) {
  let contents;
  try {
    contents = await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }

  let index;
  try {
    index = JSON.parse(contents);
  } catch {
    throw new Error("The local support vector index is not valid JSON.");
  }
  validateIndex(index, expectedEmbeddingModel);
  return index;
}

async function syncLocalVectorIndex(
  filePath,
  { corpus, embeddingModel, documents },
) {
  if (!corpus || !embeddingModel || !Array.isArray(documents)) {
    throw new Error("Local vector index sync settings are invalid.");
  }

  const previous = await readLocalVectorIndex(filePath);
  if (
    previous &&
    previous.embeddingModel !== embeddingModel &&
    previous.documents.some((document) => document.corpus !== corpus)
  ) {
    throw new Error(
      "The local vector index contains another corpus using a different embedding model.",
    );
  }
  const retainedDocuments = (previous?.documents ?? []).filter(
    (document) => document.corpus !== corpus,
  );
  const corpusDocuments = documents.map((document) => ({
    ...document,
    corpus,
  }));
  const nextIndex = {
    version: INDEX_VERSION,
    dimension: EMBEDDING_DIMENSIONS,
    embeddingModel,
    documents: [...retainedDocuments, ...corpusDocuments],
  };
  validateIndex(nextIndex, embeddingModel);

  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify(nextIndex), {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporaryPath, filePath);
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError?.code !== "ENOENT") {
        throw new AggregateError(
          [error, cleanupError],
          "Local vector index write failed and temporary-file cleanup also failed.",
        );
      }
    }
    throw error;
  }

  const nextIds = new Set(corpusDocuments.map((document) => document.id));
  const removedCount = (previous?.documents ?? []).filter(
    (document) =>
      document.corpus === corpus && !nextIds.has(document.id),
  ).length;
  return { documentCount: corpusDocuments.length, removedCount };
}

function searchLocalVectorIndex(
  index,
  queryEmbedding,
  { embeddingModel, tier, limit = MAX_POLICY_MATCHES } = {},
) {
  validateEmbedding(queryEmbedding);
  validateIndex(index, embeddingModel);

  const ranked = index.documents
    .filter((document) => document.audience === "customer")
    .map((document) => ({
      ...document,
      score: Math.max(
        0,
        Math.min(1, cosineSimilarity(document.embedding, queryEmbedding)),
      ),
    }))
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, MAX_POLICY_MATCHES)));

  return parsePolicyMatches(ranked, tier);
}

function searchLocalVectorIndexLexically(
  index,
  query,
  { tier, limit = MAX_POLICY_MATCHES } = {},
) {
  validateIndex(index);

  const queryTerms = new Set(
    tokenize(query)
      .map(normalizeOfflineTerm)
      .filter((term) => !OFFLINE_QUERY_STOP_WORDS.has(term)),
  );
  if (queryTerms.size === 0) return [];

  const queryEmbedding = embedLocalText(query);
  const ranked = index.documents
    .filter((document) => document.audience === "customer")
    .map((document) => {
      const titleTerms = new Set(
        tokenize(document.title).map(normalizeOfflineTerm),
      );
      const documentTerms = new Set(
        tokenize(`${document.title} ${document.content}`).map(normalizeOfflineTerm),
      );
      const matchedTerms = [...queryTerms].filter((term) =>
        documentTerms.has(term),
      );
      if (matchedTerms.length === 0) return null;

      const queryCoverage = matchedTerms.length / queryTerms.size;
      if (queryCoverage < 0.7) return null;
      const titleCoverage =
        matchedTerms.filter((term) => titleTerms.has(term)).length /
        queryTerms.size;
      const lexicalScore = queryCoverage * 0.7 + titleCoverage * 0.3;
      const vectorScore = Math.max(
        0,
        localCosineSimilarity(
          queryEmbedding,
          embedLocalText(`${document.title} ${document.content}`),
        ),
      );
      return {
        ...document,
        score: Math.max(lexicalScore, vectorScore),
      };
    })
    .filter((document) => document !== null)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, MAX_POLICY_MATCHES)));

  return parsePolicyMatches(ranked, tier);
}

function normalizeOfflineTerm(term) {
  const normalized = normalizeGroundingTerm(term);
  return OFFLINE_TERM_ALIASES[normalized] ?? normalized;
}

function validateIndex(index, expectedEmbeddingModel) {
  if (
    !index ||
    typeof index !== "object" ||
    index.version !== INDEX_VERSION ||
    index.dimension !== EMBEDDING_DIMENSIONS ||
    typeof index.embeddingModel !== "string" ||
    !Array.isArray(index.documents)
  ) {
    throw new Error("The local support vector index has an unsupported format.");
  }
  if (
    expectedEmbeddingModel &&
    index.embeddingModel !== expectedEmbeddingModel
  ) {
    throw new Error(
      "The local support vector index uses a different embedding model; re-ingest the corpus.",
    );
  }
  for (const document of index.documents) {
    if (
      !document ||
      typeof document !== "object" ||
      typeof document.id !== "string" ||
      typeof document.title !== "string" ||
      typeof document.content !== "string" ||
      typeof document.summary !== "string" ||
      typeof document.audience !== "string" ||
      typeof document.corpus !== "string" ||
      typeof document.source_path !== "string" ||
      typeof document.module !== "string" ||
      typeof document.content_hash !== "string" ||
      !Number.isInteger(document.chunk_index) ||
      typeof document.min_tier !== "string"
    ) {
      throw new Error("The local support vector index contains an invalid document.");
    }
    validateEmbedding(document.embedding);
  }
}

function validateEmbedding(embedding) {
  if (
    !Array.isArray(embedding) ||
    embedding.length !== EMBEDDING_DIMENSIONS ||
    embedding.some(
      (value) => typeof value !== "number" || !Number.isFinite(value),
    )
  ) {
    throw new Error("The local support vector index contains an invalid embedding.");
  }
}

function cosineSimilarity(left, right) {
  let dotProduct = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < EMBEDDING_DIMENSIONS; index += 1) {
    dotProduct += left[index] * right[index];
    leftMagnitude += left[index] * left[index];
    rightMagnitude += right[index] * right[index];
  }
  if (leftMagnitude === 0 || rightMagnitude === 0) return 0;
  return dotProduct / Math.sqrt(leftMagnitude * rightMagnitude);
}

module.exports = {
  readLocalVectorIndex,
  searchLocalVectorIndex,
  searchLocalVectorIndexLexically,
  syncLocalVectorIndex,
};
