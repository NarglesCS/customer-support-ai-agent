import agentValidation from "@/lib/support/agent-validation.js";
import {
  authorizeSupportAgentRequest,
  streamSupportAgent,
} from "@/lib/support/agent.server";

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

export async function POST(request: Request) {
  const access = await authorizeSupportAgentRequest(request);
  if ("response" in access) return access.response;

  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return jsonError("Send the support request as JSON.", 415);
  }

  const body = await readJsonBody(request);
  if ("error" in body) return jsonError(body.error, body.status);

  const validation = validateSupportAgentRequest(body.value, {
    allowSimulation: access.context.demoMode,
  });
  if (!validation.ok) return jsonError(validation.error, 400);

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
  const stream = streamSupportAgent(validation.value, {
    signal: abortController.signal,
    cancel: () => abortController.abort(),
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
