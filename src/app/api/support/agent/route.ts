import agentValidation from "@/lib/support/agent-validation.js";
import {
  authorizeSupportAgentRequest,
  clearSupportAgentSession,
  getPublicSupportAgentProfile,
  getSupportAgentProfiles,
  streamSupportAgent,
} from "@/lib/support/agent.server";
import {
  beginSupportAgentTurn,
  completeSupportAgentTurn,
  deleteSupportAgentSessionConversations,
  getSupportAgentConversationHistory,
  type SupportAgentConversationMessage,
} from "@/lib/support/agent-conversations.server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const MAX_BODY_BYTES = 32_000;

const { validateSupportAgentRequest } = agentValidation;

type JsonBodyResult =
  | { error: string; status: 400 | 413 }
  | { value: unknown };

async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { error: "The support request is too large.", status: 413 as const };
  }
  if (!request.body) {
    return { error: "The support request body is required.", status: 400 as const };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return {
          error: "The support request is too large.",
          status: 413 as const,
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      error: "The support request body could not be read.",
      status: 400 as const,
    };
  }

  try {
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {
      value: JSON.parse(new TextDecoder().decode(bytes)) as unknown,
    };
  } catch {
    return {
      error: "The support request must contain valid JSON.",
      status: 400 as const,
    };
  }
}

function jsonError(error: string, status: number) {
  return Response.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const access = await authorizeSupportAgentRequest(request);
  if ("response" in access) return access.response;

  try {
    const profileSet = await getSupportAgentProfiles(
      access.context.userId,
      undefined,
      access.context.sessionId,
    );
    if (profileSet.profiles.length === 0) {
      return jsonError(
        "No active Fairwind workspace membership was found for this account.",
        403,
      );
    }

    const customerId = new URL(request.url).searchParams.get("customerId");
    let history: SupportAgentConversationMessage[] | undefined;
    if (customerId) {
      const profile = profileSet.profiles.find(
        (candidate) => candidate.id === customerId,
      );
      if (!profile) return jsonError("Choose a valid Fairwind workspace.", 400);
      history = await getSupportAgentConversationHistory({
        userId: access.context.userId,
        sessionId: access.context.sessionId,
        workspaceId: profile.workspaceId,
      });
    }

    return Response.json(
      {
        mode: profileSet.mode,
        profiles: profileSet.profiles.map(getPublicSupportAgentProfile),
        ...(history ? { history } : {}),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error(
      "Support-agent profile or history lookup failed:",
      error instanceof Error ? error.message : "UnknownError",
    );
    return jsonError(
      "Your workspace profiles or conversation history are unavailable.",
      503,
    );
  }
}

export async function DELETE(request: Request) {
  const access = await authorizeSupportAgentRequest(request);
  if ("response" in access) return access.response;

  try {
    await deleteSupportAgentSessionConversations({
      userId: access.context.userId,
      sessionId: access.context.sessionId,
    });
    clearSupportAgentSession(
      access.context.userId,
      access.context.sessionId,
    );
  } catch (error) {
    console.error(
      "Support-agent sign-out cleanup failed:",
      error instanceof Error ? error.message : "UnknownError",
    );
    return jsonError(
      "The current conversation could not be cleared. Please try again.",
      503,
    );
  }

  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const access = await authorizeSupportAgentRequest(request);
  if ("response" in access) return access.response;

  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return jsonError("Send the support request as JSON.", 415);
  }

  const body = await readJsonBody(request);
  if ("error" in body) return jsonError(body.error, body.status);

  let profileSet: Awaited<ReturnType<typeof getSupportAgentProfiles>>;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
    profileSet = await getSupportAgentProfiles(
      access.context.userId,
      supabase,
      access.context.sessionId,
    );
  } catch (error) {
    console.error(
      "Support-agent profile lookup failed:",
      error instanceof Error ? error.message : "UnknownError",
    );
    return jsonError(
      "Your signed-in workspace subscription details are unavailable.",
      503,
    );
  }
  if (profileSet.profiles.length === 0) {
    return jsonError(
      "No active Fairwind workspace membership was found for this account.",
      403,
    );
  }

  const validation = validateSupportAgentRequest(body.value, {
    allowSimulation: access.context.demoMode,
    customerIds: profileSet.profiles.map(({ id }) => id),
  });
  if (!validation.ok) return jsonError(validation.error, 400);

  const selectedProfile = profileSet.profiles.find(
    (profile) => profile.id === validation.value.customerId,
  );
  if (!selectedProfile) {
    return jsonError("Choose a valid Fairwind workspace.", 400);
  }

  let conversationTurn: Awaited<ReturnType<typeof beginSupportAgentTurn>>;
  try {
    conversationTurn = await beginSupportAgentTurn({
      userId: access.context.userId,
      sessionId: access.context.sessionId,
      workspaceId: selectedProfile.workspaceId,
      message: validation.value.message,
    });
  } catch (error) {
    console.error(
      "Support-agent conversation could not be started:",
      error instanceof Error ? error.message : "UnknownError",
    );
    return jsonError(
      "The support conversation could not be saved. Please try again.",
      503,
    );
  }

  const abortController = new AbortController();
  if (request.signal.aborted) {
    abortController.abort();
  } else {
    request.signal.addEventListener(
      "abort",
      () => abortController.abort(),
      { once: true },
    );
  }
  const stream = streamSupportAgent(
    {
      ...validation.value,
      history: conversationTurn.history,
    },
    {
      signal: abortController.signal,
      cancel: () => abortController.abort(),
      profiles: profileSet.profiles,
      profileMode: profileSet.mode,
      sessionAccountContext:
        profileSet.sessionContexts.get(validation.value.customerId) ?? null,
      supabase,
      onDone: async (answer, omitFromModelContext) => {
        await completeSupportAgentTurn({
          userId: access.context.userId,
          sessionId: access.context.sessionId,
          conversationId: conversationTurn.conversationId,
          turnNumber: conversationTurn.turnNumber,
          answer,
          includeInModelContext: !omitFromModelContext,
        });
      },
    },
  );

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
