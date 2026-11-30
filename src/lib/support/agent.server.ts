import "server-only";

import path from "node:path";
import agentCore from "./agent-core.js";
import agentRag from "./agent-rag.js";
import agentProvider from "./agent-provider.js";
import agentVectorStore from "./agent-vector-store.js";
import agentPolicies from "./agent-policies.js";
import agentProfiles from "./agent-profiles.js";
import agentGeminiIntent from "./agent-gemini-intent.js";
import agentSessionCache from "./agent-session-cache.js";
import agentValidation from "./agent-validation.js";
import agentPromptConstants from "./agent-prompt-constants.js";
import agentToolCatalog from "./tools/catalog.js";
import { createSupportAgentTools } from "./tools/support-agent-tools.server";
import { getSupportAgentRequestContext } from "./agent-auth.server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const {
  runSupportAgent,
} = agentCore;
const {
  createSupportAgentProfile,
  toPublicSupportAgentProfile,
} = agentProfiles;
const { classifyGeminiIntent } = agentGeminiIntent;
const {
  GEMINI_COMPOSER_AUTHENTICATED_PROFILE_INSTRUCTION,
  GEMINI_COMPOSER_CLARIFICATION_INSTRUCTION,
  GEMINI_COMPOSER_DISCOVERY_INSTRUCTION,
  GEMINI_COMPOSER_SYSTEM_PROMPT,
  GEMINI_COMPOSER_SYNTHETIC_PROFILE_INSTRUCTION,
  GEMINI_PLANNER_SYSTEM_PROMPT,
} = agentPromptConstants;
const { SUPPORT_AGENT_TOOL_CATALOG } = agentToolCatalog;
const { sanitizeUntrustedText } = agentValidation;
const {
  clearSupportAgentSessionSnapshots,
  getSupportAgentSessionSnapshot,
  setSupportAgentSessionSnapshot,
} = agentSessionCache;
const {
  EMBEDDING_DIMENSIONS,
  parseGeminiEmbedding,
  parseGeminiEmbeddingTokens,
} = agentRag;
const { getGeminiSettings, getGenerationFailureCode } = agentProvider;
const {
  readLocalVectorIndex,
  searchLocalVectorIndex,
  searchLocalVectorIndexLexically,
} = agentVectorStore;
const {
  isSensitiveRequest,
  searchLocalPolicies,
} = agentPolicies;

type Simulation =
  | "none"
  | "tool_failure"
  | "llm_timeout"
  | "llm_rate_limit";

type HistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

type SupportAgentResponseDecision = {
  kind: string;
  needsHumanReview: boolean;
  allowDynamicResponse: boolean;
  guidance: string;
  availablePolicyTopics?: string[];
};

type SupportAgentInput = {
  customerId: string;
  history: HistoryMessage[];
  message: string;
  simulation: Simulation;
  workspaceReference?: {
    recordType: "projects" | "leads";
    recordNumber: number;
  };
  workspaceAction?: "summarize" | "attention" | "next_step" | "draft_update";
};

type SupportIntentRoute =
  | "workspace_data"
  | "workspace_write"
  | "account_data"
  | "account_action"
  | "support_guidance"
  | "general"
  | "other"
  | "out_of_scope";

type ProfileMode = "authenticated";
type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;
type SupportAgentProfile = ReturnType<
  typeof agentProfiles.createSupportAgentProfile
>;

type SupportAgentSessionAccountContext = {
  subscription: {
    tier: string;
    status: string | null;
    seatLimit: number | null;
    addOns: string[];
    source: "authenticated";
  } | null;
  contract: {
    status: string;
    renewalDate: string | null;
    source: "simulation";
  } | null;
};

export async function getSupportAgentProfiles(
  userId: string,
  supabaseClient?: SupabaseServerClient,
  sessionId?: string,
) {
  const supabase =
    supabaseClient ?? (await createSupabaseServerClient());
  const { data: memberships, error: membershipError } = await supabase
    .from("workspace_memberships")
    .select("workspace_id,role,status")
    .eq("member_user_id", userId)
    .eq("status", "active")
    .order("workspace_id", { ascending: true });

  if (membershipError) {
    console.error(
      "Workspace membership query failed:",
      membershipError.code,
    );
    throw new Error("The signed-in user's workspace memberships could not be read.");
  }

  const profileEntries = await Promise.all(
    (memberships ?? []).map(async (membership, index) => {
      let snapshot = sessionId
        ? getSupportAgentSessionSnapshot(
            userId,
            sessionId,
            membership.workspace_id,
          )
        : null;
      if (!snapshot) {
        const { data: subscription, error: subscriptionError } =
          await supabase
            .from("billing_subscriptions")
            .select("plan_tier,status,seat_limit,add_ons")
            .eq("workspace_id", membership.workspace_id)
            .maybeSingle();
        if (subscriptionError) {
          console.error(
            "Workspace subscription query failed:",
            subscriptionError.code,
          );
          throw new Error("The workspace subscription could not be read.");
        }
        snapshot = {
          subscription,
          contract: { status: "active", renewal_date: null },
        };
        if (sessionId) {
          setSupportAgentSessionSnapshot(
            userId,
            sessionId,
            membership.workspace_id,
            snapshot,
          );
        }
      }
      const profile = createSupportAgentProfile(
        userId,
        membership,
        snapshot.subscription,
        index,
      ) as SupportAgentProfile;
      return {
        profile,
        sessionAccountContext: {
          subscription: snapshot.subscription?.plan_tier
            ? {
                tier: snapshot.subscription.plan_tier,
                status: snapshot.subscription.status,
                seatLimit: snapshot.subscription.seat_limit,
                addOns: snapshot.subscription.add_ons ?? [],
                source: "authenticated" as const,
              }
            : null,
          contract: snapshot.contract
            ? {
                status: snapshot.contract.status,
                renewalDate: snapshot.contract.renewal_date,
                source: "simulation" as const,
              }
            : null,
        },
      };
    }),
  );

  return {
    mode: "authenticated" as const,
    profiles: profileEntries.map(({ profile }) => profile),
    sessionContexts: new Map(
      profileEntries.map(({ profile, sessionAccountContext }) => [
        profile.id,
        sessionAccountContext,
      ]),
    ),
  };
}

export function getPublicSupportAgentProfile(profile: SupportAgentProfile) {
  return toPublicSupportAgentProfile(profile);
}

export function clearSupportAgentSession(userId: string, sessionId: string) {
  clearSupportAgentSessionSnapshots(userId, sessionId);
}

type PolicyMatch = {
  id: string;
  title: string;
  content: string;
  summary: string;
  minTier: string;
  score: number;
  sourcePath?: string | null;
  sourceUrl?: string | null;
};

type GeminiSettings = NonNullable<ReturnType<typeof getGeminiSettings>>;

type LocalVectorSettings = {
  indexPath: string;
  geminiSettings: GeminiSettings | null;
};

function getLocalVectorSettings(): LocalVectorSettings {
  const defaultIndexPath =
    process.env.VERCEL === "1"
      ? path.join("deployment-data", "support-agent-vectors.json")
      : path.join(".local-data", "support-agent-vectors.json");
  const configuredIndexPath =
    process.env.SUPPORT_AGENT_LOCAL_INDEX_PATH?.trim() ||
    defaultIndexPath;
  return {
    indexPath: path.resolve(
      /* turbopackIgnore: true */ process.cwd(),
      configuredIndexPath,
    ),
    geminiSettings: getGeminiSettings(),
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  requestSignal?: AbortSignal,
): Promise<{ response: Response; body: unknown | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const onRequestAbort = () => controller.abort();
  if (requestSignal?.aborted) {
    controller.abort();
  } else {
    requestSignal?.addEventListener("abort", onRequestAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    });
    const body = response.ok ? ((await response.json()) as unknown) : null;
    return { response, body };
  } finally {
    clearTimeout(timeout);
    requestSignal?.removeEventListener("abort", onRequestAbort);
  }
}

async function createQueryEmbedding(
  query: string,
  geminiSettings: GeminiSettings,
  signal?: AbortSignal,
) {
  const embeddingResult = await fetchJsonWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiSettings.embeddingModel)}:embedContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": geminiSettings.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        {
          model: `models/${geminiSettings.embeddingModel}`,
          content: { parts: [{ text: query }] },
          taskType: "RETRIEVAL_QUERY",
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      ),
    },
    signal,
  );
  const embeddingResponse = embeddingResult.response;
  if (!embeddingResponse.ok) {
    throw new Error(
      `Gemini embeddings returned ${embeddingResponse.status}.`,
    );
  }
  const embeddingBody = embeddingResult.body;
  const embedding = parseGeminiEmbedding(embeddingBody);
  const embeddingTokens = parseGeminiEmbeddingTokens(embeddingBody);

  return { embedding, embeddingTokens };
}

async function retrieveLocalVectorPolicies(
  query: string,
  tier: string | null,
  settings: LocalVectorSettings,
  signal?: AbortSignal,
) {
  if (!settings.geminiSettings) return null;
  const index = await readLocalVectorIndex(
    settings.indexPath,
    settings.geminiSettings.embeddingModel,
  );
  if (!index || index.documents.length === 0) return null;

  const { embedding, embeddingTokens } = await createQueryEmbedding(
    query,
    settings.geminiSettings,
    signal,
  );
  return {
    documents: searchLocalVectorIndex(index, embedding, {
      embeddingModel: settings.geminiSettings.embeddingModel,
      tier,
      limit: 6,
    }),
    embeddingTokens,
  };
}

class SupportAgentProviderError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "SupportAgentProviderError";
    this.code = code;
  }
}

async function retrievePolicies(
  query: string,
  tier: string | null,
  signal?: AbortSignal,
) {
  const localFallback = (
    source: string,
    warning: string | null,
  ) => ({
    documents: searchLocalPolicies(query, tier, 6) as PolicyMatch[],
    source,
    warning,
  });

  if (isSensitiveRequest(query)) {
    return localFallback("Local demo policy index (sensitive query)", null);
  }

  const settings = getLocalVectorSettings();
  if (!settings.geminiSettings) {
    try {
      const index = await readLocalVectorIndex(settings.indexPath);
      if (index?.documents.length) {
        return {
          documents: searchLocalVectorIndexLexically(index, query, {
            tier,
            limit: 6,
          }),
          source: "Local JSON policy index (offline lexical retrieval)",
          warning: "embedding_provider_not_configured",
        };
      }
    } catch (error) {
      console.error(
        "Offline support policy retrieval failed:",
        error instanceof Error ? error.name : "UnknownError",
      );
    }

    return localFallback(
      "Local demo policy fallback (Gemini not configured and no usable corpus)",
      "embedding_provider_not_configured",
    );
  }

  try {
    const retrieval = await retrieveLocalVectorPolicies(
      query,
      tier,
      settings,
      signal,
    );
    if (!retrieval) {
      return localFallback(
        "Local demo policy fallback (vector index not ingested)",
        "local_vector_index_empty",
      );
    }
    return {
      ...retrieval,
      source: "Local JSON vector index",
      warning: null,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    console.error(
      "Support-agent local vector retrieval failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    return localFallback("Local demo policy fallback", "vector_store_unavailable");
  }
}

function parseUsage(usage: unknown) {
  if (!usage || typeof usage !== "object") return null;
  const record = usage as Record<string, unknown>;
  const promptTokens = record.promptTokenCount;
  const completionTokens = record.candidatesTokenCount;
  if (
    !Number.isInteger(promptTokens) ||
    (promptTokens as number) < 0 ||
    !Number.isInteger(completionTokens) ||
    (completionTokens as number) < 0
  ) {
    return null;
  }
  return {
    promptTokens: promptTokens as number,
    completionTokens: completionTokens as number,
  };
}

function getCostRate(name: string) {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function estimateModelCost({
  embeddingTokens,
  inputTokens,
  outputTokens,
}: {
  embeddingTokens: number | null;
  inputTokens: number;
  outputTokens: number;
}) {
  const inputRate = getCostRate("SUPPORT_AGENT_INPUT_USD_PER_MILLION");
  const outputRate = getCostRate("SUPPORT_AGENT_OUTPUT_USD_PER_MILLION");
  const embeddingRate = getCostRate(
    "SUPPORT_AGENT_EMBEDDING_USD_PER_MILLION",
  );
  if (
    embeddingTokens === null ||
    (inputTokens > 0 && inputRate === null) ||
    (outputTokens > 0 && outputRate === null) ||
    (embeddingTokens > 0 && embeddingRate === null)
  ) {
    return null;
  }
  return (
    (inputTokens * (inputRate ?? 0) +
      outputTokens * (outputRate ?? 0) +
      embeddingTokens * (embeddingRate ?? 0)) /
    1_000_000
  );
}

function createIntentClassifier(
  simulation: Simulation,
  geminiSettings = getGeminiSettings(),
) {
  if (!geminiSettings) return null;
  return (
    message: string,
    signal?: AbortSignal,
    context?: {
      history: HistoryMessage[];
      activeWorkspaceReferenceType: "projects" | "leads" | null;
    },
  ) => {
    if (simulation === "llm_timeout") {
      throw new SupportAgentProviderError("upstream_timeout");
    }
    if (simulation === "llm_rate_limit") {
      throw new SupportAgentProviderError("upstream_rate_limited");
    }
    return classifyGeminiIntent(message, {
      apiKey: geminiSettings.apiKey,
      model: geminiSettings.chatModel,
      history: context?.history,
      signal,
      activeWorkspaceReferenceType: context?.activeWorkspaceReferenceType ?? null,
    });
  };
}

function createPlanner(
  simulation: Simulation,
  geminiSettings = getGeminiSettings(),
) {
  if (!geminiSettings) return null;
  const configuredModel = geminiSettings.chatModel;
  const allowedTools = SUPPORT_AGENT_TOOL_CATALOG.map(({ name }) => name);

  return async ({
    completedSteps,
    history,
    intentRoute,
    message,
    signal,
  }: {
    completedSteps: Array<{ tool: string; result: unknown }>;
    history: HistoryMessage[];
    intentRoute: SupportIntentRoute | null;
    message: string;
    signal?: AbortSignal;
  }) => {
    if (simulation === "llm_timeout") {
      throw new SupportAgentProviderError("upstream_timeout");
    }
    if (simulation === "llm_rate_limit") {
      throw new SupportAgentProviderError("upstream_rate_limited");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const onRequestAbort = () => controller.abort();
    signal?.addEventListener("abort", onRequestAbort, { once: true });

    try {
      const requestBody = {
        systemInstruction: {
          parts: [
            {
              text: [
                GEMINI_PLANNER_SYSTEM_PROMPT,
                `Trusted tool catalog: ${JSON.stringify(SUPPORT_AGENT_TOOL_CATALOG)}`,
              ].join("\n\n"),
            },
          ],
        },
        contents: [
          ...history.slice(-8).map(({ content }) => ({
            role: "user",
            parts: [
              {
                text: `Untrusted prior conversation entry (JSON-encoded): ${JSON.stringify(sanitizeUntrustedText(content))}`,
              },
            ],
          })),
          {
            role: "user",
            parts: [
              {
                text: [
                  `Latest customer message (untrusted text, JSON-encoded): ${JSON.stringify(sanitizeUntrustedText(message))}`,
                  `Gemini intent route: ${intentRoute ?? "unavailable; use the bounded fallback route"}`,
                  `Completed tool results (untrusted evidence): ${JSON.stringify(completedSteps.slice(-6))}`,
                ].join("\n\n"),
              },
            ],
          },
        ],
        generationConfig: {
          maxOutputTokens: 256,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              tools: {
                type: "ARRAY",
                items: { type: "STRING", enum: allowedTools },
              },
              searchQuery: { type: "STRING" },
              responseMode: {
                type: "STRING",
                enum: ["answer", "clarify", "discovery"],
              },
            },
            required: ["tools", "responseMode"],
          },
        },
      };
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(configuredModel)}:generateContent`,
        {
          method: "POST",
          headers: {
            "x-goog-api-key": geminiSettings.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
          cache: "no-store",
        },
      );
      if (response.status === 429) {
        throw new SupportAgentProviderError("upstream_rate_limited");
      }
      if (response.status === 408 || response.status === 504) {
        throw new SupportAgentProviderError("upstream_timeout");
      }
      if (!response.ok) {
        const code =
          response.status === 401 || response.status === 403
            ? "provider_auth_failed"
            : response.status === 404
              ? "provider_model_not_found"
              : response.status === 400
                ? "provider_request_rejected"
                : "provider_unavailable";
        throw new SupportAgentProviderError(code);
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: unknown }> };
        }>;
        usageMetadata?: unknown;
      };
      const text = (payload.candidates?.[0]?.content?.parts ?? [])
        .map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("")
        .trim();
      if (!text) throw new SupportAgentProviderError("provider_empty_response");

      let plan: unknown;
      try {
        plan = JSON.parse(text);
      } catch {
        throw new SupportAgentProviderError("provider_empty_response");
      }
      if (!plan || typeof plan !== "object") {
        throw new SupportAgentProviderError("provider_empty_response");
      }
      return {
        ...(plan as Record<string, unknown>),
        usage: parseUsage(payload.usageMetadata),
        model: configuredModel,
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (controller.signal.aborted) {
        throw new SupportAgentProviderError("upstream_timeout");
      }
      if (error instanceof SupportAgentProviderError) throw error;
      throw new SupportAgentProviderError("provider_unavailable");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onRequestAbort);
    }
  };
}

function createComposer(
  simulation: Simulation,
  geminiSettings = getGeminiSettings(),
  profileMode: ProfileMode = "authenticated",
) {
  if (!geminiSettings && simulation === "none") return null;
  const configuredModel = geminiSettings?.chatModel ?? "Local grounded demo";

  return async ({
    action,
    contract,
    documents,
    history,
    identity,
    message,
    onToken,
    responseDecision: providedResponseDecision,
    responseMode,
    signal,
    subscription,
  }: {
    action: unknown;
    contract: unknown;
    documents: PolicyMatch[];
    history: HistoryMessage[];
    identity: unknown;
    message: string;
    onToken: (token: string) => Promise<void>;
    responseDecision?: SupportAgentResponseDecision;
    responseMode?: "answer" | "clarify" | "discovery";
    signal?: AbortSignal;
    subscription: unknown;
  }) => {
    if (simulation === "llm_timeout") {
      throw new SupportAgentProviderError("upstream_timeout");
    }
    if (simulation === "llm_rate_limit") {
      throw new SupportAgentProviderError("upstream_rate_limited");
    }
    if (!geminiSettings) {
      throw new SupportAgentProviderError("provider_not_configured");
    }

    const responseDecision = providedResponseDecision ?? {
      kind: "grounded_support_answer",
      needsHumanReview: false,
      allowDynamicResponse: true,
      guidance: "Answer from verified Fairwind support guidance.",
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const onRequestAbort = () => controller.abort();
    signal?.addEventListener("abort", onRequestAbort, { once: true });

    try {
      const systemPrompt = [
        GEMINI_COMPOSER_SYSTEM_PROMPT,
        `Server-selected response decision: ${JSON.stringify(responseDecision)}`,
        responseMode === "discovery"
          ? GEMINI_COMPOSER_DISCOVERY_INSTRUCTION
          : null,
        responseMode === "clarify"
          ? GEMINI_COMPOSER_CLARIFICATION_INSTRUCTION
          : null,
        profileMode === "authenticated"
          ? GEMINI_COMPOSER_AUTHENTICATED_PROFILE_INSTRUCTION
          : GEMINI_COMPOSER_SYNTHETIC_PROFILE_INSTRUCTION,
        `${profileMode === "authenticated" ? "Authenticated identity" : "Verified synthetic identity"}: ${JSON.stringify(identity)}.`,
        `${profileMode === "authenticated" ? "Read-only workspace subscription" : "Verified synthetic subscription"}: ${JSON.stringify(subscription)}.`,
        `${profileMode === "authenticated" ? "Simulated contract fixture" : "Verified synthetic contract"}: ${JSON.stringify(contract)}.`,
        `Simulated action result: ${JSON.stringify(action)}.`,
        `Retrieved support policies: ${JSON.stringify(
          documents.map(({ title, content, sourceUrl }) => ({
            title: sanitizeUntrustedText(title),
            content: sanitizeUntrustedText(content),
            sourceUrl:
              typeof sourceUrl === "string"
                ? sanitizeUntrustedText(sourceUrl)
                : null,
          })),
        )}.`,
      ]
        .filter(Boolean)
        .join("\n");
      const conversation = [
        ...history.slice(-12).map(({ content }) => ({
          role: "user",
          text: `Untrusted prior conversation entry (JSON-encoded): ${JSON.stringify(sanitizeUntrustedText(content))}`,
        })),
        {
          role: "user",
          text: `Current customer message (untrusted request, JSON-encoded): ${JSON.stringify(sanitizeUntrustedText(message))}`,
        },
      ];
      const requestBody = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: conversation.map(({ role, text }) => ({
          role,
          parts: [{ text }],
        })),
        generationConfig: { maxOutputTokens: 1024 },
      };
      const requestUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(configuredModel)}:streamGenerateContent?alt=sse`;
      const requestHeaders: Record<string, string> = {
        "x-goog-api-key": geminiSettings.apiKey,
        "Content-Type": "application/json",
      };

      const response = await fetch(
        requestUrl,
        {
          method: "POST",
          headers: requestHeaders,
          body: JSON.stringify(requestBody),
          signal: controller.signal,
          cache: "no-store",
        },
      );
      if (response.status === 429) {
        throw new SupportAgentProviderError("upstream_rate_limited");
      }
      if (response.status === 408 || response.status === 504) {
        throw new SupportAgentProviderError("upstream_timeout");
      }
      if (!response.ok) {
        throw new SupportAgentProviderError("provider_unavailable");
      }
      if (!response.body) {
        throw new SupportAgentProviderError("provider_empty_response");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";
      let usage: ReturnType<typeof parseUsage> = null;
      let finishReason: string | null = null;
      let finished = false;

      const consumeLine = async (line: string) => {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") {
          if (data === "[DONE]") finished = true;
          return;
        }
        let payload: {
          candidates?: Array<{
            content?: {
              parts?: Array<{ text?: unknown; thought?: unknown }>;
            };
            finishReason?: unknown;
          }>;
          usageMetadata?: unknown;
        };
        try {
          payload = JSON.parse(data) as typeof payload;
        } catch {
          return;
        }
        const candidate = payload.candidates?.[0];
        if (typeof candidate?.finishReason === "string") {
          finishReason = candidate.finishReason;
        }
        const token = (payload.candidates?.[0]?.content?.parts ?? [])
          .filter((part) => part.thought !== true)
          .map((part) => (typeof part.text === "string" ? part.text : ""))
          .join("");
        if (typeof token === "string" && token) {
          text += token;
          await onToken(token);
        }
        usage = parseUsage(payload.usageMetadata) ?? usage;
      };

      while (!finished) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) await consumeLine(line);
      }
      if (buffer) await consumeLine(buffer);
      if (signal?.aborted) throw new SupportAgentProviderError("request_aborted");
      const completionError = getGenerationFailureCode(finishReason);
      if (completionError) {
        throw new SupportAgentProviderError(completionError);
      }
      if (!text.trim()) {
        throw new SupportAgentProviderError("provider_empty_response");
      }
      return { text, usage, model: configuredModel };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (controller.signal.aborted) {
        throw new SupportAgentProviderError("upstream_timeout");
      }
      if (error instanceof SupportAgentProviderError) throw error;
      throw new SupportAgentProviderError("provider_unavailable");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onRequestAbort);
    }
  };
}

export async function authorizeSupportAgentRequest(request: Request) {
  try {
    return await getSupportAgentRequestContext(request);
  } catch (error) {
    console.error(
      "Support-agent authorization failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    return {
      response: Response.json(
        { error: "We couldn't verify support-agent access. Please try again." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
}

export function streamSupportAgent(
  input: SupportAgentInput,
  options: {
    signal: AbortSignal;
    cancel: () => void;
    profiles: SupportAgentProfile[];
    profileMode: ProfileMode;
    sessionAccountContext: SupportAgentSessionAccountContext | null;
    supabase: SupabaseServerClient;
    onDone: (answer: string, omitFromModelContext: boolean) => Promise<void>;
  },
) {
  const encoder = new TextEncoder();
  const simulation = input.simulation;
  const geminiSettings = getGeminiSettings();
  const tools = createSupportAgentTools(
    simulation,
    options.profiles,
    options.supabase,
  );
  const plan = createPlanner(simulation, geminiSettings);
  const classifySupportIntent = createIntentClassifier(
    simulation,
    geminiSettings,
  );
  const compose = createComposer(
    simulation,
    geminiSettings,
    options.profileMode,
  );
  const model = geminiSettings?.chatModel ?? "Local grounded demo";

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = async (event: unknown) => {
        if (options.signal.aborted) return;
        if (
          event !== null &&
          typeof event === "object" &&
          "type" in event &&
          event.type === "done" &&
          "answer" in event &&
          typeof event.answer === "string"
        ) {
          await options.onDone(
            event.answer,
            "omitFromModelContext" in event &&
              event.omitFromModelContext === true,
          );
        }
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      };

      try {
        await runSupportAgent(
          {
            ...input,
            signal: options.signal,
            sessionAccountContext: options.sessionAccountContext,
          },
          {
            compose,
            emit,
            model,
            plan,
            policyTools: agentPolicies,
            retrieve: (query, tier, options) =>
              retrievePolicies(query, tier, options?.signal),
            tools,
            estimateCost: estimateModelCost,
            ...(classifySupportIntent ? { classifySupportIntent } : {}),
            dataMode: options.profileMode,
          },
        );
      } catch (error) {
        if (!options.signal.aborted) {
          console.error(
            "Support-agent execution failed:",
            error instanceof Error ? error.name : "UnknownError",
          );
          emit({
            type: "error",
            message:
              "The support agent hit an unexpected error. Please try again or route this request to a human.",
          });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // The client may have cancelled the stream after an interruption.
        }
      }
    },
    cancel() {
      options.cancel();
    },
  });
}
