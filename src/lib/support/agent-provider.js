"use strict";

function getGeminiSettings(environment = process.env) {
  const apiKey = environment.SUPPORT_AGENT_GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    chatModel: environment.SUPPORT_AGENT_GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    embeddingModel:
      environment.SUPPORT_AGENT_GEMINI_EMBEDDING_MODEL?.trim() ||
      "gemini-embedding-001",
  };
}

function getGenerationFailureCode(finishReason) {
  if (finishReason === "STOP") return null;
  if (finishReason === "MAX_TOKENS") return "provider_output_truncated";
  if (typeof finishReason !== "string" || !finishReason) {
    return "provider_stream_incomplete";
  }
  return "provider_generation_stopped";
}

module.exports = { getGeminiSettings, getGenerationFailureCode };
